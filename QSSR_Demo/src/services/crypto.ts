/**
 * Client-side end-to-end encryption.
 *
 * Primitives come from the @noble libraries; nothing here implements an algorithm. What this file
 * does define is how they are combined, and that combination has NOT been independently reviewed.
 *
 *   identity key   X25519, one per room session. Safety numbers are computed from it. It only ever
 *                  protects announcements of message keys, never content.
 *   message keys   X25519, replaced regularly ("epochs" 1, 2, 3...). Old private keys are erased, so
 *                  someone who steals the current keys cannot open content from earlier epochs.
 *   wrap key       HKDF-SHA256(X25519(sender, recipient), salt = room ID, info = purpose + all public keys)
 *   body           AES-256-GCM with a random key and nonce per message
 *   per member     the body key, sealed with AES-256-GCM under that member's wrap key
 *
 * Purpose, room, sender, recipient, epochs, sequence number, timestamp and a hash of the body are
 * authenticated, so the server cannot move, re-order or re-label an envelope unnoticed.
 * There is no fallback algorithm: any failure throws and nothing is sent or shown.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes, utf8ToBytes, bytesToUtf8, concatBytes } from '@noble/ciphers/utils.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import type { IncomingEnvelope, OutgoingEnvelope, WrappedKey } from '../../shared/protocol.js';

const VERSION = 'qssr/v3';
export const toBase64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(''));
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface Peer { id: string; publicKey: string }
/** A recipient whose current message key we have learned. */
export interface KeyedPeer extends Peer { epoch: number; epochKey: string }
type KeyPair = ReturnType<typeof x25519.keygen>;

export class SecureSession {
  private readonly identity = x25519.keygen();
  readonly publicKey = toBase64(this.identity.publicKey);
  private epochs = new Map<number, KeyPair>([[1, x25519.keygen()]]);
  epoch = 1;

  get epochKey() { return toBase64(this.epochs.get(this.epoch)!.publicKey); }
  /** Starts a new epoch. The previous private key stays until `retire`, for messages already on their way. */
  rotate() { this.epochs.set(++this.epoch, x25519.keygen()); }
  /** Erases the private message keys up to and including this epoch. */
  retire(epoch: number) { for (const [n, k] of this.epochs) if (n <= epoch && n < this.epoch) { k.secretKey.fill(0); this.epochs.delete(n); } }

  /** Content, under the current message keys of both sides. */
  seal(roomId: string, selfId: string, recipients: KeyedPeer[], text: string, seq: number, ts: number): OutgoingEnvelope {
    const own = this.epochs.get(this.epoch)!;
    return this.pack('content', roomId, selfId, recipients.map((r) => ({ ...r, s: this.epoch, r: r.epoch, own, key: r.epochKey })), text, seq, ts);
  }
  /** Announcement of a message key, under the identity keys. */
  sealAnnouncement(roomId: string, selfId: string, recipients: Peer[], text: string, seq: number, ts: number): OutgoingEnvelope {
    return this.pack('announce', roomId, selfId, recipients.map((r) => ({ ...r, s: 0, r: 0, own: this.identity, key: r.publicKey })), text, seq, ts);
  }
  static isAnnouncement(env: IncomingEnvelope) { return env.wrap.s === 0 && env.wrap.r === 0; }

  openAnnouncement(roomId: string, selfId: string, sender: Peer, env: IncomingEnvelope): string {
    return this.unpack('announce', roomId, selfId, sender, sender.publicKey, this.identity, env);
  }
  open(roomId: string, selfId: string, sender: Peer, senderEpochKey: string, env: IncomingEnvelope): string {
    const own = this.epochs.get(env.wrap.r);
    if (!own || env.wrap.s < 1) throw new Error('message key no longer available');
    return this.unpack('content', roomId, selfId, sender, senderEpochKey, own, env);
  }

  /** Best effort only: JavaScript cannot guarantee that no copy of a key remains in memory. */
  destroy() { for (const k of [this.identity, ...this.epochs.values()]) k.secretKey.fill(0); this.epochs.clear(); }

  private pack(purpose: Purpose, room: string, from: string, to: (Peer & { s: number; r: number; own: KeyPair; key: string })[], text: string, seq: number, ts: number): OutgoingEnvelope {
    const bodyKey = randomBytes(32), nonce = randomBytes(12);
    const ct = gcm(bodyKey, nonce, bodyContext(purpose, room, from, seq, ts)).encrypt(utf8ToBytes(text));
    const wraps: Record<string, WrappedKey> = {};
    for (const p of to) {
      const n = randomBytes(12);
      const wrapKey = derive(purpose, room, p.own, p.key, [this.publicKey, p.publicKey, toBase64(p.own.publicKey), p.key]);
      wraps[p.id] = { n: toBase64(n), k: toBase64(gcm(wrapKey, n, wrapContext(purpose, room, from, p.id, p.s, p.r, seq, ts, nonce, ct)).encrypt(bodyKey)), s: p.s, r: p.r };
      wrapKey.fill(0);
    }
    bodyKey.fill(0);
    return { seq, ts, nonce: toBase64(nonce), ct: toBase64(ct), wraps };
  }
  private unpack(purpose: Purpose, room: string, selfId: string, sender: Peer, senderKey: string, own: KeyPair, env: IncomingEnvelope): string {
    const nonce = fromBase64(env.nonce), ct = fromBase64(env.ct), { s, r } = env.wrap;
    const wrapKey = derive(purpose, room, own, senderKey, [sender.publicKey, this.publicKey, senderKey, toBase64(own.publicKey)]);
    const bodyKey = gcm(wrapKey, fromBase64(env.wrap.n), wrapContext(purpose, room, sender.id, selfId, s, r, env.seq, env.ts, nonce, ct)).decrypt(fromBase64(env.wrap.k));
    const text = bytesToUtf8(gcm(bodyKey, nonce, bodyContext(purpose, room, sender.id, env.seq, env.ts)).decrypt(ct));
    wrapKey.fill(0);
    bodyKey.fill(0);
    return text;
  }
}

type Purpose = 'content' | 'announce';
function derive(purpose: Purpose, room: string, own: KeyPair, peerKey: string, publicKeys: string[]): Uint8Array {
  const shared = x25519.getSharedSecret(own.secretKey, fromBase64(peerKey));
  const key = hkdf(sha256, shared, utf8ToBytes(room), utf8ToBytes([`${VERSION}/${purpose}`, ...publicKeys].join('|')), 32);
  shared.fill(0);
  return key;
}
const bodyContext = (p: Purpose, room: string, from: string, seq: number, ts: number) => utf8ToBytes(`${VERSION}/${p}/body|${room}|${from}|${seq}|${ts}`);
const wrapContext = (p: Purpose, room: string, from: string, to: string, s: number, r: number, seq: number, ts: number, nonce: Uint8Array, ct: Uint8Array) =>
  utf8ToBytes(`${VERSION}/${p}/key|${room}|${from}|${to}|${s}|${r}|${seq}|${ts}|${toBase64(sha256(concatBytes(nonce, ct)))}`);

/** Both people see the same 30 digits only if neither identity key was swapped on the way. */
export function safetyNumber(roomId: string, keyA: string, keyB: string): string {
  const digest = sha256(utf8ToBytes([`${VERSION}/safety`, roomId, ...[keyA, keyB].sort()].join('|')));
  const view = new DataView(digest.buffer, digest.byteOffset);
  return Array.from({ length: 6 }, (_, i) => String(view.getUint32(i * 4) % 100_000).padStart(5, '0')).join(' ');
}
