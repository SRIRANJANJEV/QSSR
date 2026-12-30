import { io, type ManagerOptions, type Socket, type SocketOptions } from 'socket.io-client';
import type { Ack, CloseReason, IncomingEnvelope, JoinRequest, PublicParticipant, SessionGrant } from '../../shared/protocol.js';
import { bytesToHex as toHex } from '@noble/hashes/utils.js';
import { SecureSession, safetyNumber, type KeyedPeer } from './crypto.js';
import { append, follows, isEntry, isEntryText, isHeader, isKind, makeHeader, MAX_ENTRIES, type EntryKind, type TimelineEntry, type TimelineHeader } from './timeline.js';
import { RoomService, ServiceError, type CreateOptions, type JoinOptions } from './room-service.js';

/** What travels inside the encryption. The server cannot tell these apart. */
type Payload =
  | { t: 'chat'; text: string }
  | { t: 'propose'; id: string; kind: EntryKind; text: string }      // author to everyone
  | { t: 'entries'; header: TimelineHeader; entries: TimelineEntry[] } // creator to everyone, or to a newcomer
  | { t: 'key'; epoch: number; key: string; reply: boolean }           // announces a message key; the only thing sent under identity keys
  | { t: 'sync'; have: number };                                       // member to creator, after a gap
const CHUNK_BYTES = 14_000; // stays well below the server's envelope limit
/** Message keys are replaced after this time or this many sends, whichever comes first. */
export const KEY_TIMING = { rotateMs: 60_000, rotateAfter: 25, graceMs: 15_000 };
const KEY_WAIT_MS = 3000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Real backend, real encryption. Keys and messages live only in this object. */
export class LiveRoomService extends RoomService {
  readonly mode = 'live' as const;
  private socket: Socket | null = null;
  private session: SecureSession | null = null;
  private token = '';
  private seq = 0;
  private lastSeen = new Map<string, number>();
  private expiryTimer?: ReturnType<typeof setTimeout>;
  private stopWaiting: ((e: ServiceError) => void) | null = null;
  /** Entry proposals as their authors sent them, to notice if the creator records something else. */
  private proposals = new Map<string, { from: string; kind: EntryKind; text: string }>();
  private early = new Map<number, TimelineEntry>();
  private waitingEntries = new Map<string, () => void>();
  private newcomers = new Set<string>();
  private needSync = false;
  private outbox: Promise<void> = Promise.resolve();
  /** Message keys other people announced: person -> epoch -> key. Only the latest few are kept. */
  private peerKeys = new Map<string, Map<number, string>>();
  /** The epoch each person has been told about. */
  private announced = new Map<string, number>();
  private askedAt = new Map<string, number>();
  private keyReplies = new Set<string>();
  private keyWaiters = new Set<() => void>();
  private sending: Promise<unknown> = Promise.resolve();
  private sentInEpoch = 0;
  private rotateTimer?: ReturnType<typeof setInterval>;
  private typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly url?: string, private readonly timing = KEY_TIMING, private readonly options: Partial<ManagerOptions & SocketOptions> = {}) { super(); }

  /** The incident name stays on this device and in encrypted messages; the server only gets the rest. */
  async create({ title, severity, ...o }: CreateOptions) {
    await this.enter('room:create', { ...o });
    const { room } = this.state;
    if (room) this.patch({ incident: makeHeader(room.id, title, severity, room.createdAt, false) });
  }
  join(o: JoinOptions) { return this.enter('room:join', { ...o }); }
  cancelJoin() { this.stopWaiting?.(new ServiceError('CANCELLED', 'You stopped waiting.')); }
  async decide(id: string, accept: boolean) {
    await this.request('join:decide', { id, accept });
    this.patch({ requests: this.state.requests.filter((r) => r.id !== id) });
  }

  async send(text: string) {
    const { room, selfId, participants } = this.state;
    if (!room || !selfId || !this.session) throw new ServiceError('NOT_A_MEMBER', 'You are not in an active room.');
    if (this.state.connection !== 'connected') throw new ServiceError('CONNECTION_FAILED', 'Reconnecting. Your message was not sent.');
    const peers = participants.filter((p) => p.id !== selfId);
    const { env, missed } = await this.transmit({ t: 'chat', text }, peers);
    if (this.state.phase === 'active') this.addMessage({ kind: 'message', from: selfId, name: participants.find((p) => p.id === selfId)?.name, at: env.ts, text, ciphertext: env.ct });
    if (missed.length) this.system(`Not delivered to ${missed.map((p) => p.name).join(', ')}: their device did not answer the key exchange`);
  }
  async record(kind: EntryKind, text: string) {
    const { selfId, participants, timeline, incident } = this.state;
    const host = participants.find((p) => p.isHost);
    if (!selfId || !this.session || !incident) throw new ServiceError('NOT_RECORDED', 'The timeline is not ready yet. Try again in a moment.');
    if (!host) throw new ServiceError('NOT_RECORDED', 'The host has just left. Try again in a moment.');
    if (!host.connected || this.state.connection !== 'connected') throw new ServiceError('NOT_RECORDED', 'The connection is being restored. The entry was not recorded.');
    if (timeline.length >= MAX_ENTRIES) throw new ServiceError('NOT_RECORDED', `The timeline is full (${MAX_ENTRIES} entries).`);
    const id = toHex(crypto.getRandomValues(new Uint8Array(16)));
    this.proposals.set(id, { from: selfId, kind, text });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = new Promise<boolean>((ok) => { this.waitingEntries.set(id, () => ok(true)); timer = setTimeout(() => ok(false), 10_000); });
    try {
      await this.transmit({ t: 'propose', id, kind, text }, participants.filter((p) => p.id !== selfId));
      if (host.id === selfId) this.commit(id, selfId, kind, text);
      if (!(await done)) throw new ServiceError('NOT_RECORDED', 'The room creator did not confirm the entry. Check the timeline before trying again.');
    } finally { clearTimeout(timer); this.waitingEntries.delete(id); }
  }
  setTyping(active: boolean) { this.socket?.emit('typing', { active }); }
  leave() { this.socket?.emit('room:leave', {}); this.teardown('left'); }
  async end() { await this.request('room:end', {}); }

  safetyNumber(id: string) {
    const peer = this.state.participants.find((p) => p.id === id);
    return peer && this.session && this.state.room ? safetyNumber(this.state.room.id, this.session.publicKey, peer.publicKey) : null;
  }

  private async enter(event: string, payload: object) {
    this.dispose();
    this.session = new SecureSession();
    const socket = this.socket = io(this.url, { transports: ['websocket', 'polling'], tryAllTransports: true, reconnectionDelayMax: 3000, ...this.options });
    try {
      await new Promise<void>((ok, fail) => {
        const timer = setTimeout(fail, 8000);
        socket.once('connect', () => { clearTimeout(timer); ok(); });
      }).catch(() => { throw new ServiceError('CONNECTION_FAILED', 'Could not reach the server. Check your connection and try again.'); });
      this.wire(socket);
      // Listening starts before asking, and the grant is applied inside the handler, so no event is missed.
      const decision = new Promise<void>((ok, fail) => {
        this.stopWaiting = fail;
        socket.on('join:result', (r: Ack<SessionGrant>) => {
          if (r.ok) { this.begin(r.data); ok(); } else fail(new ServiceError(r.error.code, r.error.message));
        });
        socket.on('disconnect', () => fail(new ServiceError('CONNECTION_FAILED', 'The connection was lost while waiting. Ask to join again.')));
      });
      decision.catch(() => {}); // when creating a room nobody awaits it
      const reply = await this.request<SessionGrant | { waiting: true }>(event, { ...payload, publicKey: this.session.publicKey });
      if ('waiting' in reply) {
        if (this.state.phase !== 'active') this.patch({ phase: 'waiting', closeReason: null });
        await decision;
      } else this.begin(reply);
      this.stopWaiting = null;
      this.system('You joined. Compare safety numbers with your team before sharing anything sensitive.');
    } catch (e) {
      this.dispose();
      if (this.state.phase === 'waiting') this.reset();
      throw e;
    }
  }

  private begin(g: SessionGrant) {
    this.token = g.sessionToken;
    this.apply(g);
    this.patch({ messages: [], verified: [], typing: [], closeReason: null, keyChanges: 0 });
    this.announce(this.others(), true).catch(() => {});
    this.rotateTimer = setInterval(() => this.rotate(), this.timing.rotateMs);
  }

  private apply(g: SessionGrant) {
    const { participants, ...room } = g.room;
    this.patch({ phase: 'active', connection: 'connected', room, selfId: g.selfId, participants, requests: g.requests ?? [], clockOffset: g.serverNow - Date.now() });
    clearTimeout(this.expiryTimer);
    // The server enforces expiry. This covers a client that is offline when it happens.
    if (this.state.timeline.length || this.state.incident) this.needSync = true;
    this.expiryTimer = setTimeout(() => this.teardown('expired'), room.expiresAt - g.serverNow + 1500);
  }

  private wire(socket: Socket) {
    const people = () => this.state.participants;
    const nameOf = (id: string) => people().find((p) => p.id === id)?.name ?? 'Someone';

    socket.on('participant:joined', (p: PublicParticipant) => { this.patch({ participants: [...people(), p] }); this.system(`${p.name} (${p.role}) joined the room`); this.welcome(p.id); });
    socket.on('join:request', (r: JoinRequest) => this.patch({ requests: [...this.state.requests, r] }));
    socket.on('join:withdrawn', ({ id }: { id: string }) => this.patch({ requests: this.state.requests.filter((r) => r.id !== id) }));
    socket.on('room:host', ({ id }: { id: string }) => {
      this.patch({ participants: people().map((p) => ({ ...p, isHost: p.id === id })) });
      this.system(id === this.state.selfId ? 'You are now the host: you accept people and keep the timeline' : `${nameOf(id)} is now the host`);
      this.needSync = true;
      this.sync();
    });
    socket.on('participant:left', ({ id }: { id: string }) => {
      const name = nameOf(id);
      this.patch({ participants: people().filter((p) => p.id !== id), typing: this.state.typing.filter((t) => t !== id) });
      this.system(`${name} left the room`);
    });
    socket.on('participant:presence', ({ id, connected }: { id: string; connected: boolean }) => {
      this.patch({ participants: people().map((p) => (p.id === id ? { ...p, connected } : p)) });
      if (connected) this.announce(people().filter((p) => p.id === id), false).catch(() => {}); // they may have missed a key change
      if (connected && people().find((p) => p.id === id)?.isHost) { this.needSync = true; this.sync(); }
    });
    socket.on('typing', ({ id, active }: { id: string; active: boolean }) => this.markTyping(id, active));
    socket.on('msg:new', (env: IncomingEnvelope) => this.receive(env));
    socket.on('room:closed', ({ reason }: { reason: CloseReason }) => this.teardown(reason));
    socket.on('disconnect', () => { if (this.state.phase === 'active') this.patch({ connection: 'reconnecting', typing: [] }); });
    socket.on('connect', () => void this.resume());
  }

  private async resume() {
    const { phase, room, selfId } = this.state;
    if (phase !== 'active' || !room || !selfId) return;
    try {
      this.apply(await this.request<SessionGrant>('room:resume', { roomId: room.id, participantId: selfId, sessionToken: this.token }));
      // Others may have changed keys meanwhile, so ask everyone again.
      this.peerKeys.clear();
      this.announced.clear();
      this.askedAt.clear();
      await this.announce(this.others(), true).catch(() => {});
      this.sync();
      this.system('Reconnected. Messages sent while you were offline were not stored and cannot be recovered.');
    } catch (e) {
      const code = e instanceof ServiceError ? e.code : null;
      if (code === 'ROOM_EXPIRED') this.teardown('expired');
      else if (code === 'NOT_A_MEMBER') this.teardown('session_lost');
    }
  }

  private receive(env: IncomingEnvelope) {
    const { room, selfId, participants } = this.state;
    const sender = participants.find((p) => p.id === env.from);
    if (!room || !selfId || !sender || !this.session) return;
    try {
      if (env.seq <= (this.lastSeen.get(sender.id) ?? 0)) throw new Error('replayed');
      if (SecureSession.isAnnouncement(env)) {
        const p = JSON.parse(this.session.openAnnouncement(room.id, selfId, sender, env)) as Payload;
        this.lastSeen.set(sender.id, env.seq);
        this.learnKey(sender, p);
        return;
      }
      const senderKey = this.peerKeys.get(sender.id)?.get(env.wrap.s);
      if (!senderKey) { this.announce([sender], true).catch(() => {}); throw new Error('unknown message key'); }
      const payload = JSON.parse(this.session.open(room.id, selfId, sender, senderKey, env)) as Payload;
      this.lastSeen.set(sender.id, env.seq);
      if (payload.t === 'chat' && typeof payload.text === 'string') {
        this.markTyping(sender.id, false);
        this.addMessage({ kind: 'message', from: sender.id, name: sender.name, at: env.ts, text: payload.text, ciphertext: env.ct });
      } else this.handleTimeline(sender, payload);
    } catch { this.system(`A message from ${sender.name} failed verification and was discarded`); }
  }

  /* ---------- timeline: the creator's client puts entries in order, everyone checks the result ---------- */

  private get isHost() { const { participants, selfId } = this.state; return !!participants.find((p) => p.id === selfId)?.isHost; }

  private handleTimeline(sender: PublicParticipant, p: Payload) {
    if (p.t === 'propose' && typeof p.id === 'string' && p.id.length <= 64 && isKind(p.kind) && isEntryText(p.text)) {
      if (this.proposals.has(p.id)) return;
      this.proposals.set(p.id, { from: sender.id, kind: p.kind, text: p.text });
      if (this.isHost) this.commit(p.id, sender.id, p.kind, p.text);
    } else if (p.t === 'entries' && sender.isHost && isHeader(p.header) && Array.isArray(p.entries) && p.entries.every(isEntry)) this.accept(p.header, p.entries);
    else if (p.t === 'sync' && this.isHost && Number.isInteger(p.have) && p.have >= 0) {
      if (p.have < this.state.timeline.length) this.sendEntries(p.have, [sender.id]);
    } else throw new Error('unexpected payload');
  }

  /** Creator only. Name and role come from the member list, not from what the author wrote. */
  private commit(id: string, from: string, kind: EntryKind, text: string) {
    const { incident, timeline, participants } = this.state;
    const author = participants.find((p) => p.id === from);
    if (!incident || !author || timeline.length >= MAX_ENTRIES) return;
    const entry = append(incident, timeline, { proposalId: id, at: Math.round(this.now()), kind, author: author.name, role: author.role, text });
    this.patch({ timeline: [...timeline, entry] });
    this.waitingEntries.get(id)?.();
    this.sendEntries(entry.index);
  }

  private accept(header: TimelineHeader, entries: TimelineEntry[]) {
    const alert = (timelineAlert: string) => this.patch({ timelineAlert });
    const known = this.state.incident;
    if (known && JSON.stringify(known) !== JSON.stringify(header)) return alert('The room creator changed the incident details after the start.');
    if (!known) this.patch({ incident: header });
    for (const e of entries) {
      const have = this.state.timeline[e.index];
      if (have && have.hash !== e.hash) return alert(`Entry ${e.index + 1} was sent again with different content.`);
      if (!have) this.early.set(e.index, e);
    }
    for (let next; (next = this.early.get(this.state.timeline.length));) {
      this.early.delete(next.index);
      if (!follows(header, this.state.timeline, next)) return alert(`Entry ${next.index + 1} does not fit the chain and was refused.`);
      const said = this.proposals.get(next.proposalId);
      const author = said && this.state.participants.find((p) => p.id === said.from);
      if (said && (said.text !== next.text || said.kind !== next.kind || (author && (author.name !== next.author || author.role !== next.role)))) alert(`Entry ${next.index + 1} differs from what its author sent.`);
      this.patch({ timeline: [...this.state.timeline, next] });
      this.waitingEntries.get(next.proposalId)?.();
    }
    if (this.early.size) { this.needSync = true; this.sync(); }
  }

  /** Newcomers get the incident name and the timeline so far, but never earlier chat. */
  private welcome(id: string) {
    if (!this.isHost) return;
    if (!this.newcomers.size) setTimeout(() => { const ids = [...this.newcomers]; this.newcomers.clear(); this.sendEntries(0, ids); }, 150); // one message for people accepted together
    this.newcomers.add(id);
  }

  private sync() {
    const host = this.state.participants.find((p) => p.isHost);
    if (!this.needSync || !host?.connected || this.isHost) return;
    this.needSync = false;
    this.queue({ t: 'sync', have: this.state.timeline.length }, [host.id]);
  }

  private sendEntries(from: number, to?: string[]) {
    const { incident: header, timeline } = this.state;
    if (!header) return;
    let chunk: TimelineEntry[] = [], size = 0;
    const flush = () => { this.queue({ t: 'entries', header, entries: chunk }, to); chunk = []; size = 0; };
    for (const e of timeline.slice(from)) {
      const bytes = new TextEncoder().encode(JSON.stringify(e)).length;
      if (size + bytes > CHUNK_BYTES) flush();
      chunk.push(e);
      size += bytes;
    }
    if (chunk.length || from === 0) flush();
  }

  /** Background sends, in order; waits and repeats when the server's rate limit is reached. */
  private queue(payload: Payload, to?: string[]) {
    const session = this.session;
    this.outbox = this.outbox.then(async () => {
      while (session && this.session === session) {
        const peers = this.state.participants.filter((p) => p.id !== this.state.selfId && (!to || to.includes(p.id)));
        if (!peers.length) return;
        try { await this.transmit(payload, peers); return; }
        catch (e) { if (!(e instanceof ServiceError && e.code === 'RATE_LIMITED')) return; } // a member who missed it will ask again
        await pause(1500);
      }
    });
  }

  /* ---------- message keys: announced under identity keys, replaced regularly, then erased ---------- */

  private others() { return this.state.participants.filter((p) => p.id !== this.state.selfId); }

  private async announce(to: PublicParticipant[], reply: boolean) {
    const { room, selfId } = this.state, session = this.session;
    const peers = to.filter((p) => p.connected);
    if (!room || !selfId || !session || !peers.length) return;
    const epoch = session.epoch, now = Date.now();
    peers.forEach((p) => { this.announced.set(p.id, epoch); if (reply) this.askedAt.set(p.id, now); });
    const payload: Payload = { t: 'key', epoch, key: session.epochKey, reply };
    try { await this.request('msg:send', session.sealAnnouncement(room.id, selfId, peers, JSON.stringify(payload), ++this.seq, Math.round(this.now()))); }
    catch (e) { peers.forEach((p) => { if (this.announced.get(p.id) === epoch) this.announced.delete(p.id); }); throw e; }
  }

  private learnKey(sender: PublicParticipant, p: Payload) {
    if (p.t !== 'key' || !Number.isInteger(p.epoch) || p.epoch < 1 || typeof p.key !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(p.key)) throw new Error('unexpected payload');
    const keys = this.peerKeys.get(sender.id) ?? new Map<number, string>(), latest = Math.max(0, ...keys.keys());
    if (p.epoch < latest || (keys.has(p.epoch) && keys.get(p.epoch) !== p.key)) throw new Error('message key went backwards');
    keys.set(p.epoch, p.key);
    for (const n of keys.keys()) if (n < p.epoch - 1) keys.delete(n);
    this.peerKeys.set(sender.id, keys);
    this.keyWaiters.forEach((wake) => wake());
    if (!p.reply) return;
    // Many people joining together are answered with one message instead of one each.
    if (!this.keyReplies.size) setTimeout(() => {
      const ids = [...this.keyReplies];
      this.keyReplies.clear();
      this.announce(this.others().filter((x) => ids.includes(x.id)), false).catch(() => {});
    }, 80);
    this.keyReplies.add(sender.id);
  }

  private rotate() {
    const session = this.session;
    if (!session || this.state.phase !== 'active' || this.state.connection !== 'connected') return;
    const old = session.epoch;
    session.rotate();
    this.sentInEpoch = 0;
    this.patch({ keyChanges: this.state.keyChanges + 1 });
    const tell = () => this.announce(this.others().filter((p) => this.announced.get(p.id) !== session.epoch), false);
    const finish = async () => {
      while (this.session === session) {
        // The old key is erased only once everyone was told, so no message can arrive for a key that is gone.
        try { await tell(); break; } catch { await pause(2000); }
      }
      await pause(this.timing.graceMs);
      if (this.session === session) session.retire(old);
    };
    void finish();
  }

  /** Makes sure both sides know each other's current key. Waits briefly, and only once in a while, for someone silent. */
  private async exchangeKeys(peers: PublicParticipant[]) {
    const session = this.session!, online = peers.filter((p) => p.connected);
    const lacking = () => online.filter((p) => !this.peerKeys.has(p.id) && this.state.participants.some((x) => x.id === p.id));
    const recently = (p: PublicParticipant) => Date.now() - (this.askedAt.get(p.id) ?? 0) < 10_000;
    const ask = lacking().filter((p) => !recently(p));
    if (ask.length) await this.announce(ask, true);
    const tell = online.filter((p) => this.announced.get(p.id) !== session.epoch);
    if (tell.length) await this.announce(tell, false);
    const deadline = Math.max(0, ...lacking().map((p) => (this.askedAt.get(p.id) ?? 0) + KEY_WAIT_MS));
    while (lacking().length && Date.now() < deadline && this.session === session) {
      await new Promise<void>((ok) => {
        const wake = () => { clearTimeout(t); this.keyWaiters.delete(wake); ok(); };
        const t = setTimeout(wake, deadline - Date.now());
        this.keyWaiters.add(wake);
      });
    }
  }

  /** One at a time, so messages leave in the order they were written. */
  private transmit(payload: Payload, peers: PublicParticipant[]) {
    const run = this.sending.then(async () => {
      const session = this.session;
      if (!session) throw new ServiceError('NOT_A_MEMBER', 'You are not in an active room.');
      await this.exchangeKeys(peers);
      const { room, selfId } = this.state;
      if (!room || !selfId || this.session !== session) throw new ServiceError('NOT_A_MEMBER', 'You are not in an active room.');
      const present = peers.filter((p) => this.state.participants.some((x) => x.id === p.id));
      const keyed = present.flatMap((p): KeyedPeer[] => {
        const keys = this.peerKeys.get(p.id);
        if (!keys) return [];
        const epoch = Math.max(...keys.keys());
        return [{ id: p.id, publicKey: p.publicKey, epoch, epochKey: keys.get(epoch)! }];
      });
      const env = session.seal(room.id, selfId, keyed, JSON.stringify(payload), ++this.seq, Math.round(this.now()));
      await this.request('msg:send', env);
      if (++this.sentInEpoch >= this.timing.rotateAfter) this.rotate();
      return { env, missed: present.filter((p) => p.connected && !this.peerKeys.has(p.id)) };
    });
    this.sending = run.catch(() => {});
    return run;
  }

  private markTyping(id: string, active: boolean) {
    clearTimeout(this.typingTimers.get(id));
    const others = this.state.typing.filter((t) => t !== id);
    if (active) this.typingTimers.set(id, setTimeout(() => this.markTyping(id, false), 4000));
    if (active || others.length !== this.state.typing.length) this.patch({ typing: active ? [...others, id] : others });
  }

  private async request<T = unknown>(event: string, payload: object): Promise<T> {
    let ack: Ack<T>;
    try { ack = await this.socket!.timeout(8000).emitWithAck(event, payload); }
    catch { throw new ServiceError('CONNECTION_FAILED', 'The server did not respond. Try again.'); }
    if (!ack.ok) throw new ServiceError(ack.error.code, ack.error.message);
    return ack.data;
  }

  private teardown(reason: Parameters<RoomService['clear']>[0]) { this.dispose(); this.clear(reason); }
  private dispose() {
    clearTimeout(this.expiryTimer);
    clearInterval(this.rotateTimer);
    this.peerKeys.clear();
    this.announced.clear();
    this.askedAt.clear();
    this.keyReplies.clear();
    this.keyWaiters.forEach((wake) => wake());
    this.sentInEpoch = 0;
    this.typingTimers.forEach(clearTimeout);
    this.typingTimers.clear();
    this.lastSeen.clear();
    this.proposals.clear();
    this.early.clear();
    this.waitingEntries.clear();
    this.newcomers.clear();
    this.needSync = false;
    this.stopWaiting = null;
    this.session?.destroy();
    this.session = null;
    this.token = '';
    this.seq = 0;
    const s = this.socket;
    this.socket = null;
    if (s) { s.off(); setTimeout(() => s.disconnect(), 50); } // let a final "leave" flush
  }
}
