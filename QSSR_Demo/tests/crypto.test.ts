import assert from 'node:assert/strict';
import test from 'node:test';
import { formatRoomId, normalizeRoomId, ROOM_ID_PATTERN, type IncomingEnvelope, type OutgoingEnvelope } from '../shared/protocol.js';
import { fromBase64, safetyNumber, SecureSession, toBase64 } from '../src/services/crypto.js';

const ROOM = 'QS-7K2M-9XQ4-B3TD-W8RN';
const a = new SecureSession(), b = new SecureSession(), c = new SecureSession();
const A = { id: 'a', publicKey: a.publicKey }, B = { id: 'b', publicKey: b.publicKey };
const incoming = (e: OutgoingEnvelope, to: string, over: Partial<IncomingEnvelope> = {}): IncomingEnvelope =>
  ({ from: 'a', seq: e.seq, ts: e.ts, nonce: e.nonce, ct: e.ct, wrap: e.wraps[to], ...over });
const sealed = () => a.seal(ROOM, 'a', [B], 'héllo 🔐', 1, 1000);
const flip = (s: string) => { const x = fromBase64(s); x[0] ^= 1; return toBase64(x); };

test('recipient decrypts; ciphertext does not contain the plaintext', () => {
  const e = sealed();
  assert.equal(b.open(ROOM, 'b', A, incoming(e, 'b')), 'héllo 🔐');
  assert.ok(!Buffer.from(e.ct, 'base64').includes(Buffer.from('héllo')));
});
test('same text encrypts differently each time', () => assert.notEqual(sealed().ct, sealed().ct));
test('a third party cannot open a wrap meant for someone else', () => {
  assert.throws(() => c.open(ROOM, 'b', A, incoming(sealed(), 'b')));
});
test('tampering or relabelling is rejected', () => {
  const e = sealed();
  const cases: Partial<IncomingEnvelope>[] = [{ ct: flip(e.ct) }, { nonce: flip(e.nonce) }, { seq: 2 }, { ts: 1001 }, { wrap: { ...e.wraps.b, k: flip(e.wraps.b.k) } }, { wrap: sealed().wraps.b }];
  for (const over of cases) assert.throws(() => b.open(ROOM, 'b', A, incoming(e, 'b', over)), JSON.stringify(Object.keys(over)));
  assert.throws(() => b.open('QS-0000-0000-0000-0000', 'b', A, incoming(e, 'b')), 'other room');
  assert.throws(() => b.open(ROOM, 'b', { id: 'c', publicKey: c.publicKey }, incoming(e, 'b')), 'other sender');
});
test('safety numbers match on both sides and change when a key is swapped', () => {
  assert.equal(safetyNumber(ROOM, a.publicKey, b.publicKey), safetyNumber(ROOM, b.publicKey, a.publicKey));
  assert.notEqual(safetyNumber(ROOM, a.publicKey, b.publicKey), safetyNumber(ROOM, a.publicKey, c.publicKey));
  assert.match(safetyNumber(ROOM, a.publicKey, b.publicKey), /^(\d{5} ){5}\d{5}$/);
});
test('a destroyed session can no longer decrypt', () => {
  const d = new SecureSession();
  const e = a.seal(ROOM, 'a', [{ id: 'd', publicKey: d.publicKey }], 'x', 1, 1);
  d.destroy();
  assert.throws(() => d.open(ROOM, 'd', A, incoming(e, 'd')));
});
test('room IDs match the pattern and survive being pasted as a link', () => {
  const id = formatRoomId(crypto.getRandomValues(new Uint8Array(16)));
  assert.match(id, ROOM_ID_PATTERN);
  assert.equal(normalizeRoomId(` https://x.test/join#${id.toLowerCase()} `), id);
});
