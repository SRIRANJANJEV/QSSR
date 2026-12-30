import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { EXPIRING_THRESHOLD_MS, formatRoomId, type AdminRoom, type CloseReason, type Role, type RoomInfo } from '../shared/protocol.js';

export interface Participant {
  id: string; name: string; role: Role; publicKey: string; isHost: boolean; accountId?: string;
  tokenHash: string; socketId: string | null; lastSeq: number; graceTimer?: NodeJS.Timeout;
}
export interface Room {
  id: string; ref: string; createdAt: number; expiresAt: number; maxParticipants: number;
  participants: Map<string, Participant>; pending: Map<string, PendingJoin>; timer: NodeJS.Timeout;
}
/** Not a member: receives nothing from the room until the creator accepts. */
export interface PendingJoin { id: string; name: string; role: Role; publicKey: string; accountId?: string; socketId: string }
interface Tombstone { ref: string; reason: CloseReason; createdAt: number; expiresAt: number; closedAt: number; max: number }

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const TOMBSTONE_MS = 10 * 60_000;

/** All room state lives here, in process memory only. */
export class RoomManager {
  private rooms = new Map<string, Room>();
  /** Lets us answer "expired" instead of "invalid" for 10 minutes. Holds a hash, never the ID. */
  private tombstones = new Map<string, Tombstone>();
  onClosed: (room: Room, reason: CloseReason) => void = () => {};

  create(maxParticipants: number, lifetimeSec: number): Room {
    let id: string;
    do id = formatRoomId(randomBytes(16)); while (this.rooms.has(id));
    const createdAt = Date.now();
    const room: Room = {
      id, ref: `${id.slice(0, 7)}-****`, createdAt, expiresAt: createdAt + lifetimeSec * 1000, maxParticipants,
      participants: new Map(), pending: new Map(),
      timer: setTimeout(() => this.close(id, 'expired'), lifetimeSec * 1000),
    };
    this.rooms.set(id, room);
    return room;
  }

  /** The deadline is checked on every access, so a late timer can never extend a room. */
  get(id: string): Room | undefined {
    const room = this.rooms.get(id);
    if (room && room.expiresAt <= Date.now()) { this.close(id, 'expired'); return undefined; }
    return room;
  }
  wasClosed(id: string): boolean { this.prune(); return this.tombstones.has(sha256(id)); }

  add(room: Room, name: string, role: Role, publicKey: string, isHost: boolean, accountId?: string): { participant: Participant; token: string } {
    const token = randomBytes(24).toString('base64url');
    const participant: Participant = { id: randomUUID(), name, role, publicKey, isHost, accountId, tokenHash: sha256(token), socketId: null, lastSeq: 0 };
    room.participants.set(participant.id, participant);
    return { participant, token };
  }
  remove(room: Room, participantId: string): void {
    const p = room.participants.get(participantId);
    if (p) { clearTimeout(p.graceTimer); room.participants.delete(participantId); }
  }

  close(id: string, reason: CloseReason): boolean {
    const room = this.rooms.get(id);
    if (!room) return false;
    clearTimeout(room.timer);
    this.rooms.delete(id);
    this.tombstones.set(sha256(id), { ref: room.ref, reason, createdAt: room.createdAt, expiresAt: room.expiresAt, closedAt: Date.now(), max: room.maxParticipants });
    this.onClosed(room, reason);
    for (const p of room.participants.values()) clearTimeout(p.graceTimer);
    room.participants.clear();
    room.pending.clear();
    return true;
  }
  closeByRef(ref: string, createdAt: number): boolean {
    for (const r of this.rooms.values()) if (r.ref === ref && r.createdAt === createdAt) return this.close(r.id, 'ended_by_admin');
    return false;
  }
  *all() { yield* this.rooms.values(); }
  closeAll(reason: CloseReason) { for (const id of [...this.rooms.keys()]) this.close(id, reason); }

  get size() { return this.rooms.size; }
  get participantCount() { let n = 0; for (const r of this.rooms.values()) n += r.participants.size; return n; }

  adminList(): AdminRoom[] {
    this.prune();
    const now = Date.now();
    const live = [...this.rooms.values()].map((r): AdminRoom => ({
      ref: r.ref, status: r.expiresAt - now <= EXPIRING_THRESHOLD_MS ? 'expiring' : 'active',
      participants: r.participants.size, maxParticipants: r.maxParticipants, createdAt: r.createdAt, expiresAt: r.expiresAt,
    }));
    const closed = [...this.tombstones.values()].reverse().slice(0, 20).map((t): AdminRoom => ({
      ref: t.ref, status: t.reason === 'expired' ? 'expired' : 'ended', participants: 0, maxParticipants: t.max,
      createdAt: t.createdAt, expiresAt: t.expiresAt, closedAt: t.closedAt,
    }));
    return [...live, ...closed];
  }
  private prune() {
    const cutoff = Date.now() - TOMBSTONE_MS;
    for (const [k, t] of this.tombstones) if (t.closedAt < cutoff || this.tombstones.size > 500) this.tombstones.delete(k);
  }
}

export function toRoomInfo(room: Room): RoomInfo {
  return {
    id: room.id, createdAt: room.createdAt, expiresAt: room.expiresAt, maxParticipants: room.maxParticipants,
    participants: [...room.participants.values()].map(({ id, name, role, publicKey, isHost, accountId, socketId }) => ({ id, name, role, publicKey, isHost, member: Boolean(accountId), connected: socketId !== null })),
  };
}
