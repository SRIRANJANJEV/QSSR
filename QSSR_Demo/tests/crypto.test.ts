import assert from 'node:assert/strict';
import test from 'node:test';
import { formatRoomId, normalizeRoomId, ROOM_ID_PATTERN, type IncomingEnvelope, type OutgoingEnvelope } from '../shared/protocol.js';
import { fromBase64, safetyNumber, SecureSession, toBase64, type KeyedPeer } from '../src/services/crypto.js';

const ROOM = 'QS-7K2M-9XQ4-B3TD-W8RN';
const a = new SecureSession(), b = new SecureSession(), c = new SecureSession();
const peer = (id: string, s: SecureSession): KeyedPeer => ({ id, publicKey: s.publicKey, epoch: s.epoch, epochKey: s.epochKey });
const A = peer('a', a), aKey = a.epochKey;
const incoming = (e: OutgoingEnvelope, to: string, over: Partial<IncomingEnvelope> = {}): IncomingEnvelope =>
  ({ from: 'a', seq: e.seq, ts: e.ts, nonce: e.nonce, ct: e.ct, wrap: e.wraps[to], ...over });
const sealed = () => a.seal(ROOM, 'a', [peer('b', b)], 'héllo 🔐', 1, 1000);
const flip = (s: string) => { const x = fromBase64(s); x[0] ^= 1; return toBase64(x); };

test('recipient decrypts; ciphertext does not contain the plaintext', () => {
  const e = sealed();
  assert.equal(b.open(ROOM, 'b', A, aKey, incoming(e, 'b')), 'héllo 🔐');
  assert.ok(!Buffer.from(e.ct, 'base64').includes(Buffer.from('héllo')));
});
test('same text encrypts differently each time', () => assert.notEqual(sealed().ct, sealed().ct));
test('a third party cannot open a wrap meant for someone else', () => {
  assert.throws(() => c.open(ROOM, 'b', A, aKey, incoming(sealed(), 'b')));
});
test('tampering or relabelling is rejected', () => {
  const e = sealed(), w = e.wraps.b;
  const cases: Partial<IncomingEnvelope>[] = [{ ct: flip(e.ct) }, { nonce: flip(e.nonce) }, { seq: 2 }, { ts: 1001 }, { wrap: { ...w, k: flip(w.k) } }, { wrap: { ...w, s: 2 } }, { wrap: { ...w, r: 2 } }, { wrap: sealed().wraps.b }];
  for (const over of cases) assert.throws(() => b.open(ROOM, 'b', A, aKey, incoming(e, 'b', over)), JSON.stringify(Object.keys(over)));
  assert.throws(() => b.open('QS-0000-0000-0000-0000', 'b', A, aKey, incoming(e, 'b')), 'other room');
  assert.throws(() => b.open(ROOM, 'b', peer('c', c), c.epochKey, incoming(e, 'b')), 'other sender');
  assert.throws(() => b.open(ROOM, 'b', { id: 'a', publicKey: c.publicKey }, aKey, incoming(e, 'b')), 'other identity with the same message key');
});
test('announcements and content cannot stand in for each other', () => {
  const n = a.sealAnnouncement(ROOM, 'a', [peer('b', b)], 'key', 1, 1000);
  assert.ok(SecureSession.isAnnouncement(incoming(n, 'b')));
  assert.equal(b.openAnnouncement(ROOM, 'b', A, incoming(n, 'b')), 'key');
  assert.throws(() => c.openAnnouncement(ROOM, 'b', A, incoming(n, 'b')));
  assert.throws(() => b.openAnnouncement(ROOM, 'b', peer('a', c), incoming(n, 'b')), 'forged by someone without the identity key');
  assert.throws(() => b.openAnnouncement(ROOM, 'b', A, incoming(sealed(), 'b')));
  assert.throws(() => b.open(ROOM, 'b', A, a.publicKey, incoming(n, 'b', { wrap: { ...n.wraps.b, s: 1, r: 1 } })));
});
test('after rotation and erasure, every key still held on both sides cannot open earlier content', () => {
  const x = new SecureSession(), y = new SecureSession(), X = peer('a', x), oldKey = x.epochKey;
  const old = incoming(x.seal(ROOM, 'a', [peer('b', y)], 'earlier secret', 1, 1), 'b');
  x.rotate(); y.rotate();
  assert.equal(y.open(ROOM, 'b', X, oldKey, old), 'earlier secret', 'still readable while in transit');
  x.retire(1); y.retire(1);
  // A thief takes a full copy of both devices now: identity keys and all remaining message keys.
  for (const thief of [x, y]) for (const r of [0, 1, 2]) for (const key of [oldKey, x.epochKey, x.publicKey, y.epochKey, y.publicKey])
    assert.throws(() => thief.open(ROOM, 'b', X, key, { ...old, wrap: { ...old.wrap, r } }));
  assert.throws(() => y.openAnnouncement(ROOM, 'b', X, old));
  const next = incoming(x.seal(ROOM, 'a', [peer('b', y)], 'new', 2, 2), 'b');
  assert.equal(next.wrap.s, 2);
  assert.equal(y.open(ROOM, 'b', X, x.epochKey, next), 'new');
});
test('safety numbers match on both sides, survive rotation and change when an identity is swapped', () => {
  const n = safetyNumber(ROOM, a.publicKey, b.publicKey), r = new SecureSession(), before = r.publicKey;
  assert.equal(n, safetyNumber(ROOM, b.publicKey, a.publicKey));
  assert.notEqual(n, safetyNumber(ROOM, a.publicKey, c.publicKey));
  assert.match(n, /^(\d{5} ){5}\d{5}$/);
  r.rotate();
  assert.equal(r.publicKey, before);
});
test('a destroyed session can no longer decrypt', () => {
  const d = new SecureSession();
  const e = a.seal(ROOM, 'a', [peer('d', d)], 'x', 1, 1);
  d.destroy();
  assert.throws(() => d.open(ROOM, 'd', A, aKey, incoming(e, 'd')));
});
test('room IDs match the pattern and survive being pasted as a link', () => {
  const id = formatRoomId(crypto.getRandomValues(new Uint8Array(16)));
  assert.match(id, ROOM_ID_PATTERN);
  assert.equal(normalizeRoomId(` https://x.test/join#${id.toLowerCase()} `), id);
});
