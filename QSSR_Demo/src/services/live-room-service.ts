import { io, type Socket } from 'socket.io-client';
import type { Ack, CloseReason, IncomingEnvelope, JoinRequest, PublicParticipant, SessionGrant } from '../../shared/protocol.js';
import { SecureSession, safetyNumber } from './crypto.js';
import { RoomService, ServiceError, type CreateOptions, type JoinOptions } from './room-service.js';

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
  private typingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly url?: string) { super(); }

  create(o: CreateOptions) { return this.enter('room:create', { ...o }); }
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
    const env = this.session.seal(room.id, selfId, peers, text, ++this.seq, Math.round(this.now()));
    await this.request('msg:send', env);
    if (this.state.phase === 'active') this.addMessage({ kind: 'message', from: selfId, name: participants.find((p) => p.id === selfId)?.name, at: env.ts, text, ciphertext: env.ct });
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
    const socket = this.socket = io(this.url, { transports: ['websocket', 'polling'], tryAllTransports: true, reconnectionDelayMax: 3000 });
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
    this.patch({ messages: [], verified: [], typing: [], closeReason: null });
  }

  private apply(g: SessionGrant) {
    const { participants, ...room } = g.room;
    this.patch({ phase: 'active', connection: 'connected', room, selfId: g.selfId, participants, requests: g.requests ?? [], clockOffset: g.serverNow - Date.now() });
    clearTimeout(this.expiryTimer);
    // The server enforces expiry. This covers a client that is offline when it happens.
    this.expiryTimer = setTimeout(() => this.teardown('expired'), room.expiresAt - g.serverNow + 1500);
  }

  private wire(socket: Socket) {
    const people = () => this.state.participants;
    const nameOf = (id: string) => people().find((p) => p.id === id)?.name ?? 'Someone';

    socket.on('participant:joined', (p: PublicParticipant) => { this.patch({ participants: [...people(), p] }); this.system(`${p.name} joined the room`); });
    socket.on('join:request', (r: JoinRequest) => this.patch({ requests: [...this.state.requests, r] }));
    socket.on('join:withdrawn', ({ id }: { id: string }) => this.patch({ requests: this.state.requests.filter((r) => r.id !== id) }));
    socket.on('participant:left', ({ id }: { id: string }) => {
      const name = nameOf(id);
      this.patch({ participants: people().filter((p) => p.id !== id), typing: this.state.typing.filter((t) => t !== id) });
      this.system(`${name} left the room`);
    });
    socket.on('participant:presence', ({ id, connected }: { id: string; connected: boolean }) =>
      this.patch({ participants: people().map((p) => (p.id === id ? { ...p, connected } : p)) }));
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
    this.markTyping(sender.id, false);
    try {
      if (env.seq <= (this.lastSeen.get(sender.id) ?? 0)) throw new Error('replayed');
      const text = this.session.open(room.id, selfId, sender, env);
      this.lastSeen.set(sender.id, env.seq);
      this.addMessage({ kind: 'message', from: sender.id, name: sender.name, at: env.ts, text, ciphertext: env.ct });
    } catch { this.system(`A message from ${sender.name} failed verification and was discarded`); }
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
    this.typingTimers.forEach(clearTimeout);
    this.typingTimers.clear();
    this.lastSeen.clear();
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
