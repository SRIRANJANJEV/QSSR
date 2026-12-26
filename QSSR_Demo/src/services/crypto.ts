/**
 * Client-side end-to-end encryption.
 *
 * Primitives come from the @noble libraries; nothing here implements an algorithm. What this file
 * does define is how they are combined, and that combination has NOT been independently reviewed.
 *
 *   identity   fresh X25519 key pair per room session, held only in memory
 *   wrap key   HKDF-SHA256(X25519(sender, recipient), salt = room ID, info = version + both public keys)
 *   body       AES-256-GCM with a random key and nonce per message
 *   per member the body key, sealed with AES-256-GCM under that member's wrap key
 *
 * Room, sender, recipient, sequence number, timestamp and a hash of the body are authenticated as
 * associated data, so the server cannot move, re-order or re-label an envelope unnoticed.
 * There is no fallback algorithm: any failure throws and nothing is sent or shown.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { randomBytes, utf8ToBytes, bytesToUtf8, concatBytes } from '@noble/ciphers/utils.js';
import { x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import type { IncomingEnvelope, OutgoingEnvelope } from '../../shared/protocol.js';

const VERSION = 'qssr/v1';
export const toBase64 = (b: Uint8Array) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(''));
export const fromBase64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export interface Peer { id: string; publicKey: string }

export class SecureSession {
  private readonly keys = x25519.keygen();
  readonly publicKey = toBase64(this.keys.publicKey);

  seal(roomId: string, selfId: string, recipients: Peer[], text: string, seq: number, ts: number): OutgoingEnvelope {
    const bodyKey = randomBytes(32), nonce = randomBytes(12);
    const ct = gcm(bodyKey, nonce, bodyContext(roomId, selfId, seq, ts)).encrypt(utf8ToBytes(text));
    const wraps: OutgoingEnvelope['wraps'] = {};
    for (const r of recipients) {
      const n = randomBytes(12);
      const wrapKey = this.wrapKey(roomId, r.publicKey, this.publicKey, r.publicKey);
      wraps[r.id] = { n: toBase64(n), k: toBase64(gcm(wrapKey, n, wrapContext(roomId, selfId, r.id, seq, ts, nonce, ct)).encrypt(bodyKey)) };
      wrapKey.fill(0);
    }
    bodyKey.fill(0);
    return { seq, ts, nonce: toBase64(nonce), ct: toBase64(ct), wraps };
  }

  open(roomId: string, selfId: string, sender: Peer, env: IncomingEnvelope): string {
    const nonce = fromBase64(env.nonce), ct = fromBase64(env.ct);
    const wrapKey = this.wrapKey(roomId, sender.publicKey, sender.publicKey, this.publicKey);
    const bodyKey = gcm(wrapKey, fromBase64(env.wrap.n), wrapContext(roomId, sender.id, selfId, env.seq, env.ts, nonce, ct)).decrypt(fromBase64(env.wrap.k));
    const text = bytesToUtf8(gcm(bodyKey, nonce, bodyContext(roomId, sender.id, env.seq, env.ts)).decrypt(ct));
    wrapKey.fill(0);
    bodyKey.fill(0);
    return text;
  }

  /** Best effort only: JavaScript cannot guarantee that no copy of a key remains in memory. */
  destroy() { this.keys.secretKey.fill(0); }

  private wrapKey(roomId: string, peerKey: string, senderKey: string, recipientKey: string): Uint8Array {
    const shared = x25519.getSharedSecret(this.keys.secretKey, fromBase64(peerKey));
    return hkdf(sha256, shared, utf8ToBytes(roomId), utf8ToBytes(`${VERSION}/wrap|${senderKey}|${recipientKey}`), 32);
  }
}

const bodyContext = (room: string, from: string, seq: number, ts: number) => utf8ToBytes(`${VERSION}/body|${room}|${from}|${seq}|${ts}`);
const wrapContext = (room: string, from: string, to: string, seq: number, ts: number, nonce: Uint8Array, ct: Uint8Array) =>
  utf8ToBytes(`${VERSION}/key|${room}|${from}|${to}|${seq}|${ts}|${toBase64(sha256(concatBytes(nonce, ct)))}`);

/** Both people see the same 30 digits only if neither public key was swapped on the way. */
export function safetyNumber(roomId: string, keyA: string, keyB: string): string {
  const digest = sha256(utf8ToBytes([`${VERSION}/safety`, roomId, ...[keyA, keyB].sort()].join('|')));
  const view = new DataView(digest.buffer, digest.byteOffset);
  return Array.from({ length: 6 }, (_, i) => String(view.getUint32(i * 4) % 100_000).padStart(5, '0')).join(' ');
}
