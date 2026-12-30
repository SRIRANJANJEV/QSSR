import type { CloseReason, ErrorCode, JoinRequest, PublicParticipant, Role, RoomInfo } from '../../shared/protocol.js';
import { exportTimeline, fingerprintOf, type EntryKind, type TimelineEntry, type TimelineHeader } from './timeline.js';

export type Mode = 'demo' | 'live';

export interface ChatMessage {
  id: string; kind: 'message' | 'system'; from?: string; name?: string; at: number; text: string;
  /** What the server relayed for this message. Present only when it really was encrypted. */
  ciphertext?: string;
}
export interface RoomState {
  /** waiting = asked to join, the creator has not decided yet */
  phase: 'idle' | 'waiting' | 'active' | 'closed';
  connection: 'connected' | 'reconnecting';
  room: Omit<RoomInfo, 'participants'> | null;
  selfId: string | null;
  participants: PublicParticipant[];
  /** People asking to join. Only the room creator ever has any. */
  requests: JoinRequest[];
  messages: ChatMessage[];
  /** Incident name and severity. Known to participants only; null until the creator's copy arrives. */
  incident: TimelineHeader | null;
  timeline: TimelineEntry[];
  /** Set when the timeline we received contradicts itself or its author. */
  timelineAlert: string | null;
  /** How often this device has replaced its message key in this room. */
  keyChanges: number;
  typing: string[];
  verified: string[];
  /** serverTime - localTime, so every client counts down to the same instant */
  clockOffset: number;
  closeReason: CloseReason | 'left' | 'session_lost' | null;
}
export interface CreateOptions { name: string; role: Role; title: string; severity: string; lifetimeSec: number; maxParticipants: number }
export interface JoinOptions { name: string; role: Role; roomId: string }

export class ServiceError extends Error {
  constructor(readonly code: ErrorCode, message: string) { super(message); }
}

const EMPTY: RoomState = {
  phase: 'idle', connection: 'connected', room: null, selfId: null, participants: [], requests: [], messages: [], incident: null, timeline: [], timelineAlert: null, keyChanges: 0, typing: [], verified: [], clockOffset: 0, closeReason: null,
};

/** The UI talks only to this class. Demo and live modes are interchangeable implementations. */
export abstract class RoomService {
  abstract readonly mode: Mode;
  protected state: RoomState = EMPTY;
  private listeners = new Set<() => void>();
  private messageId = 0;

  abstract create(o: CreateOptions): Promise<void>;
  /** Settles once the creator has decided. */
  abstract join(o: JoinOptions): Promise<void>;
  abstract cancelJoin(): void;
  abstract decide(requestId: string, accept: boolean): Promise<void>;
  abstract send(text: string): Promise<void>;
  /** Settles once the entry is part of the chain. */
  abstract record(kind: EntryKind, text: string): Promise<void>;
  abstract setTyping(active: boolean): void;
  abstract leave(): void;
  abstract end(): Promise<void>;
  /** Digits two people compare to detect a swapped key; null when there are no real keys. */
  abstract safetyNumber(participantId: string): string | null;

  subscribe = (l: () => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getState = () => this.state;
  toggleVerified(id: string) {
    const v = this.state.verified;
    this.patch({ verified: v.includes(id) ? v.filter((x) => x !== id) : [...v, id] });
  }
  fingerprint() { const { incident, timeline } = this.state; return incident && fingerprintOf(incident, timeline); }
  exportTimeline() { const { incident, timeline } = this.state; return incident && exportTimeline(incident, timeline); }
  reset() { this.state = EMPTY; this.emit(); }

  protected patch(p: Partial<RoomState>) { this.state = { ...this.state, ...p }; this.emit(); }
  protected addMessage(m: Omit<ChatMessage, 'id'>) {
    this.patch({ messages: [...this.state.messages, { ...m, id: String(++this.messageId) }].slice(-500) });
  }
  protected system(text: string) { this.addMessage({ kind: 'system', at: this.now(), text }); }
  protected now() { return Date.now() + this.state.clockOffset; }
  /** Drops every reference to the session: room, people, messages. */
  protected clear(closeReason: RoomState['closeReason']) { this.state = { ...EMPTY, phase: 'closed', closeReason }; this.emit(); }
  private emit() { this.listeners.forEach((l) => l()); }
}
