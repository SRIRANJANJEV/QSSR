/** Wire protocol shared by the browser client and the server. No secrets are defined here. */

export const MAX_ROOM_CAPACITY = 20;
export const MAX_NAME_LENGTH = 32;
export const MAX_MESSAGE_CHARS = 2000;
export const EXPIRING_THRESHOLD_MS = 30_000;
export const CLOCK_SKEW_MS = 30_000;

/** Chosen by each person and confirmed by the creator on acceptance. A label, not a permission. */
export const ROLES = ['Incident lead', 'SOC analyst', 'Incident responder', 'Forensic investigator', 'Security manager', 'Technical lead', 'Legal', 'External specialist', 'Other'] as const;
export type Role = (typeof ROLES)[number];

/** Crockford-style alphabet: no I, L, O or U, so IDs survive being read aloud. */
export const ID_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const ROOM_ID_PATTERN = /^QS(-[0-9A-HJKMNP-TV-Z]{4}){4}$/;

/** 16 symbols x 5 bits = 80 bits. `random` must come from a CSPRNG. */
export function formatRoomId(random: Uint8Array): string {
  const s = Array.from(random.subarray(0, 16), (b) => ID_ALPHABET[b & 31]).join('');
  return `QS-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}`;
}

/** Accepts a bare ID or a pasted invitation link. */
export function normalizeRoomId(input: string): string {
  const afterHash = input.includes('#') ? input.slice(input.lastIndexOf('#') + 1) : input;
  return afterHash.trim().toUpperCase().replace(/\s+/g, '');
}

export type ErrorCode =
  | 'INVALID_ROOM' | 'ROOM_EXPIRED' | 'ROOM_FULL' | 'RATE_LIMITED' | 'INVALID_PAYLOAD'
  | 'NOT_A_MEMBER' | 'REPLAY_REJECTED' | 'SERVER_BUSY' | 'NOT_ALLOWED' | 'JOIN_DECLINED'
  | 'SIGN_IN_REQUIRED'
  | 'CONNECTION_FAILED' | 'CANCELLED' | 'NOT_RECORDED'; // these three are raised by the client only

export type Ack<T> = { ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string } };

export type CloseReason = 'expired' | 'ended_by_host' | 'ended_by_admin' | 'server_shutdown' | 'access_revoked';

export interface PublicParticipant {
  id: string;
  name: string;
  role: Role;
  publicKey: string; // base64 X25519 public key
  isHost: boolean;
  /** Signed in with a team passkey. The server vouches for this; guests chose their own name. */
  member: boolean;
  connected: boolean;
}

export interface RoomInfo {
  id: string;
  createdAt: number;
  expiresAt: number;
  maxParticipants: number;
  participants: PublicParticipant[];
}

/** Someone waiting for the room creator's decision. Sent to the creator only. */
export interface JoinRequest { id: string; name: string; role: Role; member: boolean }

export interface SessionGrant {
  selfId: string;
  sessionToken: string;
  room: RoomInfo;
  serverNow: number;
  /** People still waiting; present only for the room creator. */
  requests?: JoinRequest[];
}

/** The message body encrypted once; its random key wrapped separately for every recipient. */
export interface WrappedKey { n: string; k: string; /** message key epochs of sender and recipient; 0 = identity key */ s: number; r: number }
export interface OutgoingEnvelope {
  seq: number; ts: number; nonce: string; ct: string;
  wraps: Record<string, WrappedKey>;
}
export interface IncomingEnvelope {
  from: string; seq: number; ts: number; nonce: string; ct: string; wrap: WrappedKey;
}

export interface ServerLimits { lifetimesSec: number[]; maxCapacity: number }

export interface MemberSession { account: { name: string; role: Role } | null; required: boolean }

/* ---------- Admin API ---------- */
export type LogLevel = 'INFO' | 'WARNING' | 'SECURITY' | 'ERROR';
export interface LogEntry { id: number; at: number; level: LogLevel; event: string; detail: string }

export interface AccountInfo { id: string; name: string; role: Role; createdAt: number; status: 'active' | 'invited' | 'link_expired' }

export type Health = 'online' | 'offline' | 'unknown' | 'not_configured';
export interface StatusItem { state: Health; detail: string }

export interface AdminRoom {
  ref: string; // masked: the full room ID is a join credential and is never sent to the dashboard
  status: 'active' | 'expiring' | 'expired' | 'ended';
  participants: number; maxParticipants: number;
  createdAt: number; expiresAt: number; closedAt?: number;
}

export interface MetricPoint { at: number; cpu: number | null; ram: number; rx: number | null; tx: number | null }

export interface AdminSnapshot {
  simulated: boolean;
  now: number;
  status: { backend: StatusItem; realtime: StatusItem; https: StatusItem; firewall: StatusItem; uptimeSec: number };
  system: {
    platform: string; cpuModel: string; cores: number; cpuPercent: number | null;
    ramTotal: number; ramUsed: number; diskTotal: number | null; diskUsed: number | null;
    netRxPerSec: number | null; netTxPerSec: number | null;
    process: { pid: number; node: string; rssBytes: number; heapUsedBytes: number; eventLoopLagMs: number };
    history: MetricPoint[];
  };
  rooms: AdminRoom[];
  totals: { activeRooms: number; participants: number; sockets: number; relayedEnvelopes: number; roomsCreated: number; roomsClosed: number };
  security: { rateLimited: number; invalidRequests: number; rejectedConnections: number; failedAdminLogins: number; failedSignIns: number; connectionErrors: number; replaysRejected: number; failedJoins: number };
  network: { publicPort: number; adminBind: string; publicUrl: string | null; websocketClients: number; pollingClients: number; interfaces: { name: string; address: string; family: string }[] };
  settings: { key: string; value: string; reloadable: boolean }[];
}
