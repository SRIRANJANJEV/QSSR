import type http from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import { CLOCK_SKEW_MS, MAX_NAME_LENGTH, ROLES, ROOM_ID_PATTERN, type Ack, type ErrorCode, type IncomingEnvelope, type JoinRequest, type Role, type SessionGrant } from '../shared/protocol.js';
import type { Accounts } from './accounts.js';
import type { Config } from './config.js';
import { Counters, WindowLimiter } from './limits.js';
import type { Logger } from './logger.js';
import { RoomManager, sha256, toRoomInfo, type Participant, type Room } from './rooms.js';

/** Keeps a flood of requests from burying the creator. */
const MAX_PENDING = 40;

class Refusal extends Error { constructor(readonly code: ErrorCode, message: string) { super(message); } }

const b64 = (bytes: number) => z.string().length(Math.ceil(bytes / 3) * 4).regex(/^[A-Za-z0-9+/]+={0,2}$/);
const name = z.string().trim().min(1).max(MAX_NAME_LENGTH).regex(/^[^\p{C}<>]+$/u);
const role = z.enum(ROLES);
const roomId = z.string().regex(ROOM_ID_PATTERN);
const publicKey = b64(32);
const epoch = z.number().int().min(0).max(1_000_000);

const schemas = {
  create: z.strictObject({ name, role, publicKey, lifetimeSec: z.number().int(), maxParticipants: z.number().int().min(2) }),
  join: z.strictObject({ name, role, publicKey, roomId }),
  resume: z.strictObject({ roomId, participantId: z.uuid(), sessionToken: z.string().length(32) }),
  decide: z.strictObject({ id: z.uuid(), accept: z.boolean() }),
  empty: z.strictObject({}),
  typing: z.strictObject({ active: z.boolean() }),
  send: z.strictObject({
    seq: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), ts: z.number().int(),
    nonce: b64(12), ct: z.string().min(24).max(60_000).regex(/^[A-Za-z0-9+/]+={0,2}$/),
    wraps: z.record(z.uuid(), z.strictObject({ n: b64(12), k: b64(48), s: epoch, r: epoch })),
  }),
};

export function clientIp(req: http.IncomingMessage, trustProxy: boolean): string {
  const peer = req.socket.remoteAddress ?? 'unknown';
  const fromLoopback = peer === '127.0.0.1' || peer === '::1' || peer === '::ffff:127.0.0.1';
  const real = req.headers['x-real-ip'];
  return trustProxy && fromLoopback && typeof real === 'string' ? real : peer;
}

export function attachRealtime(server: http.Server, config: Config, rooms: RoomManager, counters: Counters, logger: Logger, accounts: Accounts): Server {
  const perIp = new Map<string, number>();
  const createLimiter = new WindowLimiter(60_000);
  const joinLimiter = new WindowLimiter(60_000);
  const messageLimiter = new WindowLimiter(10_000);
  const keyLimiter = new WindowLimiter(10_000);
  const typingLimiter = new WindowLimiter(10_000);

  const io = new Server(server, {
    // Hard transport cap. The smaller maxEnvelopeBytes check below gives a friendly error first.
    maxHttpBufferSize: 64 * 1024,
    serveClient: false,
    cors: { origin: config.allowedOrigins, methods: ['GET', 'POST'] },
    allowRequest: (req, done) => {
      // Browsers do not apply CORS to WebSockets, so Origin is checked here for every transport.
      const origin = req.headers.origin;
      let ok = true;
      if (origin) {
        try { ok = new URL(origin).host === req.headers.host || config.allowedOrigins.includes(origin); } catch { ok = false; }
      }
      const ip = clientIp(req, config.trustProxy);
      const reason = !ok ? 'origin_not_allowed' : (perIp.get(ip) ?? 0) >= config.limits.maxConnectionsPerIp ? 'too_many_connections' : null;
      if (reason) { counters.rejectedConnections++; logger.log('SECURITY', 'connection_rejected', { ip, reason }); }
      done(null, !reason);
    },
  });

  const hostOf = (room: Room) => [...room.participants.values()].find((p) => p.isHost);
  const requestsOf = (room: Room): JoinRequest[] => [...room.pending.values()].map(({ id, name, role, accountId }) => ({ id, name, role, member: Boolean(accountId) }));
  const toHost = (room: Room, event: string, payload: unknown) => {
    const host = hostOf(room);
    if (host?.socketId) io.to(host.socketId).emit(event, payload);
  };
  /** Ends one request without admitting the person. */
  const turnAway = (room: Room, id: string, code: ErrorCode, message: string) => {
    const req = room.pending.get(id);
    if (!req) return;
    room.pending.delete(id);
    const s = io.sockets.sockets.get(req.socketId);
    if (s) s.data.pending = undefined;
    counters.failedJoins++;
    s?.emit('join:result', { ok: false, error: { code, message } } satisfies Ack<SessionGrant>);
    toHost(room, 'join:withdrawn', { id });
  };

  rooms.onClosed = (room, reason) => {
    counters.roomsClosed++;
    logger.log('INFO', 'room_closed', { room: room.ref, reason });
    io.to(room.id).emit('room:closed', { reason });
    for (const id of [...room.pending.keys()]) turnAway(room, id, 'ROOM_EXPIRED', 'The room closed before you were let in.');
    for (const p of room.participants.values()) {
      const s = p.socketId ? io.sockets.sockets.get(p.socketId) : undefined;
      if (s) { s.data.roomId = s.data.participantId = undefined; void s.leave(room.id); }
    }
  };

  /**
   * Someone must always be able to accept people and order the timeline. Signed-in team members come
   * first, then whoever has been in the room longest. Waiting requests move to the new host.
   */
  const handOver = (room: Room) => {
    const present = [...room.participants.values()].filter((p) => p.socketId);
    const next = present.find((p) => p.accountId) ?? present[0];
    if (!next) {
      for (const id of [...room.pending.keys()]) turnAway(room, id, 'NOT_ALLOWED', 'Nobody is left in this room to let you in.');
      return;
    }
    next.isHost = true;
    io.to(room.id).emit('room:host', { id: next.id });
    for (const r of requestsOf(room)) toHost(room, 'join:request', r);
    logger.log('INFO', 'host_changed', { room: room.ref });
  };

  const drop = (room: Room, p: Participant) => {
    if (!room.participants.has(p.id)) return;
    rooms.remove(room, p.id);
    io.to(room.id).emit('participant:left', { id: p.id });
    logger.log('INFO', 'participant_left', { room: room.ref, count: room.participants.size });
    if (p.isHost) handOver(room);
  };

  /** Revoking an account also removes the person from rooms they are already in. */
  accounts.onRevoked = (accountId) => {
    for (const room of [...rooms.all()]) {
      for (const p of [...room.pending.values()]) if (p.accountId === accountId) turnAway(room, p.id, 'NOT_ALLOWED', 'Your team account was removed.');
      for (const p of [...room.participants.values()]) {
        if (p.accountId !== accountId) continue;
        const s = p.socketId ? io.sockets.sockets.get(p.socketId) : undefined;
        if (s) { s.data.roomId = s.data.participantId = undefined; void s.leave(room.id); s.emit('room:closed', { reason: 'access_revoked' }); }
        drop(room, p);
      }
    }
  };

  io.on('connection', (socket: Socket) => {
    const ip = clientIp(socket.request, config.trustProxy);
    perIp.set(ip, (perIp.get(ip) ?? 0) + 1);
    // Handshakes that start together all pass the earlier check, so the cap is enforced again here.
    if (perIp.get(ip)! > config.limits.maxConnectionsPerIp) {
      counters.rejectedConnections++;
      logger.log('SECURITY', 'connection_rejected', { ip, reason: 'too_many_connections' });
      socket.on('disconnect', () => perIp.set(ip, perIp.get(ip)! - 1));
      socket.disconnect(true);
      return;
    }

    /** Membership is resolved from server-side socket state, never from anything the client claims. */
    const membership = (): { room: Room; me: Participant } => {
      const room = socket.data.roomId ? rooms.get(socket.data.roomId) : undefined;
      const me = room?.participants.get(socket.data.participantId);
      if (!room || !me || me.socketId !== socket.id) throw new Refusal('NOT_A_MEMBER', 'You are not in an active room.');
      return { room, me };
    };
    const requireFree = () => { if (socket.data.roomId || socket.data.pending) throw new Refusal('NOT_ALLOWED', 'Leave the current room first.'); };

    const known = new Set<string>();
    const on = <S extends z.ZodType, R>(event: string, schema: S, handler: (p: z.infer<S>) => R) => {
      known.add(event);
      socket.on(event, (payload: unknown, ack?: unknown) => {
        const reply = (r: Ack<R>) => { if (typeof ack === 'function') ack(r); };
        try {
          const parsed = schema.safeParse(payload);
          if (!parsed.success) throw new Refusal('INVALID_PAYLOAD', 'The request was not in the expected format.');
          reply({ ok: true, data: handler(parsed.data) });
        } catch (e) {
          if (e instanceof Refusal) {
            if (e.code === 'INVALID_PAYLOAD') counters.invalidRequests++;
            if (e.code === 'RATE_LIMITED') counters.rateLimited++;
            if (e.code === 'REPLAY_REJECTED') counters.replaysRejected++;
            if (e.code !== 'NOT_A_MEMBER') logger.log(e.code === 'ROOM_EXPIRED' || e.code === 'ROOM_FULL' ? 'WARNING' : 'SECURITY', 'request_refused', { ip, code: e.code, reason: event });
            reply({ ok: false, error: { code: e.code, message: e.message } });
          } else {
            logger.log('ERROR', 'handler_failed', { reason: event });
            reply({ ok: false, error: { code: 'SERVER_BUSY', message: 'The server could not complete the request.' } });
          }
        }
      });
    };

    /** Signed-in members always appear under their account's name and role, whatever the client sent. */
    const identify = (p: { name: string; role: Role }) => {
      const account = accounts.fromCookie(socket.handshake.headers.cookie);
      if (!account && config.signInRequired) throw new Refusal('SIGN_IN_REQUIRED', 'This server is for team members. Sign in with your passkey first.');
      return account ? { name: account.name, role: account.role, accountId: account.id } : { name: p.name, role: p.role };
    };

    /** `who` is the person entering, which for an accepted request is not the socket being handled. */
    const enter = (who: Socket, room: Room, person: { name: string; role: Role; accountId?: string }, key: string, isHost: boolean): SessionGrant => {
      const { participant, token } = rooms.add(room, person.name, person.role, key, isHost, person.accountId);
      participant.socketId = who.id;
      who.data.roomId = room.id;
      who.data.participantId = participant.id;
      who.to(room.id).emit('participant:joined', { id: participant.id, name: person.name, role: person.role, member: Boolean(person.accountId), publicKey: key, isHost, connected: true });
      void who.join(room.id);
      return { selfId: participant.id, sessionToken: token, room: toRoomInfo(room), serverNow: Date.now() };
    };

    on('room:create', schemas.create, (p) => {
      requireFree();
      if (!createLimiter.take(ip, config.limits.createPerMinutePerIp)) throw new Refusal('RATE_LIMITED', 'Too many rooms created. Wait a minute and try again.');
      if (!config.lifetimesSec.includes(p.lifetimeSec) || p.maxParticipants > config.maxCapacity) throw new Refusal('INVALID_PAYLOAD', 'That lifetime or participant limit is not allowed.');
      if (rooms.size >= config.limits.maxRooms) throw new Refusal('SERVER_BUSY', 'The server is at its room limit. Try again later.');
      const person = identify(p);
      const room = rooms.create(p.maxParticipants, p.lifetimeSec);
      counters.roomsCreated++;
      logger.log('INFO', 'room_created', { room: room.ref });
      return enter(socket, room, person, p.publicKey, true);
    });

    on('room:join', schemas.join, (p) => {
      requireFree();
      if (!joinLimiter.take(ip, config.limits.joinPerMinutePerIp)) throw new Refusal('RATE_LIMITED', 'Too many join attempts. Wait a minute and try again.');
      const person = identify(p);
      const room = rooms.get(p.roomId);
      if (!room) {
        counters.failedJoins++;
        if (rooms.wasClosed(p.roomId)) throw new Refusal('ROOM_EXPIRED', 'This room has expired.');
        throw new Refusal('INVALID_ROOM', 'No active room has this ID.');
      }
      if (room.participants.size >= room.maxParticipants) { counters.failedJoins++; throw new Refusal('ROOM_FULL', 'This room is full.'); }
      if (!hostOf(room)) throw new Refusal('NOT_ALLOWED', 'Nobody is left in this room to let you in.');
      if (room.pending.size >= MAX_PENDING) throw new Refusal('SERVER_BUSY', 'Too many people are waiting for this room. Try again shortly.');
      const id = randomUUID();
      room.pending.set(id, { id, ...person, publicKey: p.publicKey, socketId: socket.id });
      socket.data.pending = { roomId: room.id, id };
      toHost(room, 'join:request', { id, name: person.name, role: person.role, member: 'accountId' in person } satisfies JoinRequest);
      logger.log('INFO', 'join_requested', { room: room.ref, count: room.pending.size });
      return { waiting: true }; // the decision follows as a join:result event
    });

    on('join:decide', schemas.decide, (p) => {
      const { room, me } = membership();
      if (!me.isHost) throw new Refusal('NOT_ALLOWED', 'Only the host can let people in.');
      const req = room.pending.get(p.id);
      const who = req && io.sockets.sockets.get(req.socketId);
      if (!req || !who) throw new Refusal('NOT_ALLOWED', 'That person is no longer waiting.');
      if (!p.accept) {
        logger.log('INFO', 'join_declined', { room: room.ref });
        turnAway(room, req.id, 'JOIN_DECLINED', 'The room creator did not let you in.');
        return {};
      }
      // Check and insert happen in one synchronous step, so the limit cannot be exceeded.
      if (room.participants.size >= room.maxParticipants) throw new Refusal('ROOM_FULL', 'This room is full.');
      room.pending.delete(req.id);
      who.data.pending = undefined;
      who.emit('join:result', { ok: true, data: enter(who, room, req, req.publicKey, false) } satisfies Ack<SessionGrant>);
      logger.log('INFO', 'participant_joined', { room: room.ref, count: room.participants.size });
      if (room.participants.size >= room.maxParticipants) for (const id of [...room.pending.keys()]) turnAway(room, id, 'ROOM_FULL', 'This room is full.');
      return {};
    });

    on('room:resume', schemas.resume, (p): SessionGrant => {
      requireFree();
      if (!joinLimiter.take(ip, config.limits.joinPerMinutePerIp)) throw new Refusal('RATE_LIMITED', 'Too many attempts. Wait a minute and try again.');
      const room = rooms.get(p.roomId);
      if (!room) throw new Refusal('ROOM_EXPIRED', 'This room has expired.');
      const me = room.participants.get(p.participantId);
      if (!me || !timingSafeEqual(Buffer.from(me.tokenHash), Buffer.from(sha256(p.sessionToken)))) throw new Refusal('NOT_A_MEMBER', 'This session has ended.');
      clearTimeout(me.graceTimer);
      const old = me.socketId ? io.sockets.sockets.get(me.socketId) : undefined;
      me.socketId = socket.id;
      if (old && old.id !== socket.id) { old.data.roomId = old.data.participantId = undefined; old.disconnect(true); }
      socket.data.roomId = room.id;
      socket.data.participantId = me.id;
      void socket.join(room.id);
      socket.to(room.id).emit('participant:presence', { id: me.id, connected: true });
      if (!hostOf(room)) handOver(room); // everyone else had gone offline
      return { selfId: me.id, sessionToken: p.sessionToken, room: toRoomInfo(room), serverNow: Date.now(), ...(me.isHost && { requests: requestsOf(room) }) };
    });

    on('room:leave', schemas.empty, () => {
      const { room, me } = membership();
      socket.data.roomId = socket.data.participantId = undefined;
      void socket.leave(room.id);
      drop(room, me);
      return {};
    });

    on('room:end', schemas.empty, () => {
      const { room, me } = membership();
      if (!me.isHost) throw new Refusal('NOT_ALLOWED', 'Only the host can end the room.');
      rooms.close(room.id, 'ended_by_host');
      return {};
    });

    on('typing', schemas.typing, (p) => {
      const { room, me } = membership();
      if (typingLimiter.take(me.id, 20)) socket.to(room.id).emit('typing', { id: me.id, active: p.active });
      return {};
    });

    on('msg:send', schemas.send, (p) => {
      const { room, me } = membership();
      // Key announcements have their own allowance, so a busy key exchange cannot block someone's messages.
      const announcement = Object.values(p.wraps).length > 0 && Object.values(p.wraps).every((w) => w.s === 0 && w.r === 0);
      const allowed = announcement ? keyLimiter.take(me.id, config.limits.messagesPer10Sec * 2) : messageLimiter.take(me.id, config.limits.messagesPer10Sec);
      if (!allowed) throw new Refusal('RATE_LIMITED', 'You are sending too quickly. Wait a few seconds.');
      if (JSON.stringify(p).length > config.limits.maxEnvelopeBytes) throw new Refusal('INVALID_PAYLOAD', 'The message is too large.');
      if (p.seq <= me.lastSeq) throw new Refusal('REPLAY_REJECTED', 'Duplicate or out-of-order message rejected.');
      if (Math.abs(Date.now() - p.ts) > CLOCK_SKEW_MS) throw new Refusal('REPLAY_REJECTED', 'Message timestamp is outside the accepted window.');
      me.lastSeq = p.seq;
      let delivered = 0;
      for (const other of room.participants.values()) {
        const wrap = p.wraps[other.id];
        if (other.id === me.id || !wrap || !other.socketId) continue;
        const out: IncomingEnvelope = { from: me.id, seq: p.seq, ts: p.ts, nonce: p.nonce, ct: p.ct, wrap };
        io.to(other.socketId).emit('msg:new', out);
        delivered++;
      }
      if (!announcement) counters.relayedEnvelopes++;
      return { delivered };
    });

    socket.onAny((event: string) => {
      if (!known.has(event)) { counters.invalidRequests++; logger.log('SECURITY', 'unknown_event', { ip }); }
    });

    socket.on('disconnect', (reason) => {
      const left = (perIp.get(ip) ?? 1) - 1;
      if (left > 0) perIp.set(ip, left); else perIp.delete(ip);
      if (reason === 'transport error' || reason === 'parse error' || reason === 'ping timeout') {
        counters.connectionErrors++;
        logger.log('WARNING', 'connection_error', { ip, reason: reason.replace(' ', '_') });
      }
      const asked = socket.data.pending as { roomId: string; id: string } | undefined;
      const askedRoom = asked && rooms.get(asked.roomId);
      if (askedRoom?.pending.delete(asked!.id)) toHost(askedRoom, 'join:withdrawn', { id: asked!.id });
      const room = socket.data.roomId ? rooms.get(socket.data.roomId) : undefined;
      const me = room?.participants.get(socket.data.participantId);
      if (!room || !me || me.socketId !== socket.id) return;
      me.socketId = null;
      socket.to(room.id).emit('participant:presence', { id: me.id, connected: false });
      me.graceTimer = setTimeout(() => drop(room, me), config.resumeGraceMs);
    });
  });

  return io;
}
