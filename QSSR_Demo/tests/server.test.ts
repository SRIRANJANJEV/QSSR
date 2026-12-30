import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { io } from 'socket.io-client';
import type { IncomingEnvelope } from '../shared/protocol.js';
import { SecureSession } from '../src/services/crypto.js';
import { append, verifyTimeline } from '../src/services/timeline.js';
import { acceptAll, client, raw, startServer, texts, until, wait } from './helpers.js';

let s: Awaited<ReturnType<typeof startServer>>;
before(async () => { s = await startServer(); });
after(() => s.app.stop());
const host = async (lifetimeSec = 300, maxParticipants = 20) => { const c = acceptAll(client(s.url)); await c.create({ name: 'Host', lifetimeSec, maxParticipants }); return c; };
const guest = async (roomId: string, name = 'Guest') => { const c = client(s.url); await c.join({ name, roomId }); return c; };
const idOf = (c: ReturnType<typeof client>) => c.getState().room!.id;
const code = (c: string) => (e: unknown) => (e as { code: string }).code === c;

test('create, join, chat both ways, typing, leave', async () => {
  const h = await host(), g = await guest(idOf(h));
  await until(() => h.getState().participants.length === 2);
  await h.send('from host');
  await g.send('from guest');
  await until(() => texts(g).length === 2 && texts(h).length === 2);
  assert.deepEqual(texts(g).sort(), ['from guest', 'from host']);
  h.setTyping(true);
  await until(() => g.getState().typing.length === 1);
  assert.equal(h.safetyNumber(g.getState().selfId!), g.safetyNumber(h.getState().selfId!));
  g.leave();
  await until(() => h.getState().participants.length === 1);
  assert.equal(g.getState().closeReason, 'left');
  h.leave();
});

test('server memory, logs and relayed traffic never contain the plaintext', async () => {
  const secret = 'PLAINTEXT-CANARY-9313';
  const h = await host(), g = await guest(idOf(h), 'NAME-CANARY');
  await until(() => h.getState().participants.length === 2);
  const wire: string[] = [];
  raw(g).onAny((...a) => wire.push(JSON.stringify(a)));
  await h.send(secret);
  await until(() => texts(g).includes(secret));
  assert.ok(wire.some((w) => w.includes('msg:new')));
  assert.ok(!wire.join().includes(secret));
  const logs = JSON.stringify(s.app.logger.recent());
  assert.ok(!logs.includes(secret) && !logs.includes('NAME-CANARY') && !logs.includes(idOf(h)));
  h.leave(); g.leave();
});

test('20 people fit, the 21st is refused, and all 19 others receive a message', async () => {
  const h = await host();
  // 24 simultaneous attempts for 19 free places
  const tries = await Promise.allSettled(Array.from({ length: 24 }, (_, i) => guest(idOf(h), `G${i}`)));
  const inside = tries.flatMap((t) => (t.status === 'fulfilled' ? [t.value] : []));
  const refused = tries.flatMap((t) => (t.status === 'rejected' ? [t.reason.code] : []));
  assert.equal(inside.length, 19);
  assert.deepEqual(refused, Array(5).fill('ROOM_FULL'));
  await until(() => h.getState().participants.length === 20);
  await h.send('all hands');
  await until(() => inside.every((g) => texts(g).includes('all hands')));
  [h, ...inside].forEach((c) => c.leave());
});

test('a capacity above 20 and unlisted lifetimes are refused', async () => {
  await assert.rejects(host(300, 21), code('INVALID_PAYLOAD'));
  await assert.rejects(host(7), code('INVALID_PAYLOAD'));
});

test('expiry: clients are told, state is removed, joining says expired', async () => {
  const h = await host(1), id = idOf(h), g = await guest(id);
  await h.send('soon gone');
  await until(() => h.getState().phase === 'closed' && g.getState().phase === 'closed');
  assert.equal(g.getState().closeReason, 'expired');
  assert.deepEqual(g.getState().messages, []);
  assert.equal(g.getState().room, null);
  assert.equal(s.app.rooms.get(id), undefined);
  await assert.rejects(guest(id), code('ROOM_EXPIRED'));
  await assert.rejects(g.send('late'), code('NOT_A_MEMBER'));
});

test('unknown room is invalid; only the creator can end a room', async () => {
  await assert.rejects(guest('QS-0000-0000-0000-0000'), code('INVALID_ROOM'));
  const h = await host(), g = await guest(idOf(h));
  await assert.rejects(g.end(), code('NOT_ALLOWED'));
  await h.end();
  await until(() => g.getState().closeReason === 'ended_by_host');
});

const strictHost = async () => { const c = client(s.url); await c.create({ name: 'Host', lifetimeSec: 300, maxParticipants: 3 }); return c; };
/** Asks to join without waiting for the answer. */
const ask = async (h: ReturnType<typeof client>, name: string) => {
  const c = client(s.url), before = h.getState().requests.length;
  const result = c.join({ name, roomId: idOf(h) }).then(() => 'in', (e) => e.code as string);
  await until(() => h.getState().requests.length === before + 1 && c.getState().phase === 'waiting');
  return { c, result, id: h.getState().requests.at(-1)!.id };
};

test('nobody enters or receives anything before the creator accepts', async () => {
  const h = await strictHost(), member = await ask(h, 'Member');
  await h.decide(member.id, true);
  assert.equal(await member.result, 'in');
  const w = await ask(h, 'Waiting');
  assert.equal(member.c.getState().requests.length, 0, 'only the creator sees requests');
  const heard: string[] = [];
  raw(w.c).onAny((e) => heard.push(e));
  await h.send('members only');
  await until(() => texts(member.c).includes('members only'));
  h.setTyping(true);
  await wait(100);
  assert.deepEqual(heard, []);
  assert.equal(h.getState().participants.length, 2);
  const probe = async (event: string, p: object, c = w.c) => (await raw(c).timeout(3000).emitWithAck(event, p)).error?.code;
  assert.equal(await probe('typing', { active: true }), 'NOT_A_MEMBER');
  assert.equal(await probe('join:decide', { id: w.id, accept: true }), 'NOT_A_MEMBER', 'cannot accept oneself');
  assert.equal(await probe('join:decide', { id: w.id, accept: true }, member.c), 'NOT_ALLOWED', 'members cannot accept');
  await h.decide(w.id, true);
  assert.equal(await w.result, 'in');
  assert.deepEqual(texts(w.c), [], 'no earlier messages');
  assert.equal(h.getState().participants.length, 3);
  h.leave(); member.c.leave(); w.c.leave();
});

test('declined, cancelled, full, closed; the host role passes on when the creator leaves', async () => {
  const h = await strictHost();
  const no = await ask(h, 'No');
  await h.decide(no.id, false);
  assert.equal(await no.result, 'JOIN_DECLINED');
  assert.equal(no.c.getState().phase, 'idle');
  const gone = await ask(h, 'Gone');
  gone.c.cancelJoin();
  assert.equal(await gone.result, 'CANCELLED');
  await until(() => h.getState().requests.length === 0);
  await assert.rejects(h.decide(gone.id, true), code('NOT_ALLOWED'));
  const [a, b, c] = [await ask(h, 'A'), await ask(h, 'B'), await ask(h, 'C')];
  await h.decide(a.id, true);
  await h.decide(b.id, true);
  assert.equal(await c.result, 'ROOM_FULL');
  b.c.leave();
  await until(() => h.getState().participants.length === 2);
  const late = await ask(h, 'Late');
  h.leave();
  await until(() => a.c.getState().requests.length === 1);
  assert.ok(a.c.getState().participants.find((p) => p.id === a.c.getState().selfId)!.isHost);
  await a.c.decide(late.id, true);
  assert.equal(await late.result, 'in');
  const roomId = idOf(a.c), last = await ask(a.c, 'Last');
  late.c.leave();
  await until(() => a.c.getState().participants.length === 1);
  a.c.leave();
  assert.equal(await last.result, 'NOT_ALLOWED', 'nobody left to decide');
  await assert.rejects(client(s.url).join({ name: 'X', roomId }), code('NOT_ALLOWED'));
  const h2 = await strictHost(), z = await ask(h2, 'Z');
  await h2.end();
  assert.equal(await z.result, 'ROOM_EXPIRED');
});

test('the creator still sees requests after reconnecting', async (t) => {
  const r = await startServer({ resumeGraceMs: 8000 });
  t.after(() => r.app.stop());
  const h = client(r.url), g = client(r.url);
  await h.create({ name: 'Host', lifetimeSec: 300, maxParticipants: 5 });
  raw(h).io.engine.close();
  await until(() => h.getState().connection === 'reconnecting');
  const joined = g.join({ name: 'Guest', roomId: idOf(h) });
  await until(() => h.getState().connection === 'connected' && h.getState().requests.length === 1, 6000);
  await h.decide(h.getState().requests[0].id, true);
  await joined;
  assert.equal(g.getState().participants.length, 2);
});

const hashes = (c: ReturnType<typeof client>) => c.getState().timeline.map((e) => e.hash);
const incidentRoom = async () => { const h = acceptAll(client(s.url)); await h.create({ name: 'Lead', title: 'TITLE-CANARY', severity: 'Critical', lifetimeSec: 300, maxParticipants: 20 }); return h; };

test('incident name and timeline reach every member encrypted, in one identical chain', async () => {
  const h = await incidentRoom(), a = await guest(idOf(h), 'Ann'), b = await guest(idOf(h), 'Ben');
  const wire: string[] = [];
  raw(b).onAny((...x) => wire.push(JSON.stringify(x)));
  await until(() => [a, b].every((c) => c.getState().incident?.title === 'TITLE-CANARY'));
  assert.equal(h.getState().participants.find((p) => p.name === 'Ann')!.role, 'SOC analyst');
  await Promise.all([h.record('Decision', 'ENTRY-CANARY one'), a.record('Action', 'ENTRY-CANARY two'), b.record('Finding', 'ENTRY-CANARY three')]);
  await until(() => [h, a, b].every((c) => c.getState().timeline.length === 3));
  assert.deepEqual(hashes(a), hashes(h));
  assert.deepEqual(hashes(b), hashes(h));
  assert.equal(a.fingerprint(), h.fingerprint());
  assert.equal(h.getState().timeline.find((e) => e.text.endsWith('two'))!.author, 'Ann');
  assert.ok([h, a, b].every((c) => c.getState().timelineAlert === null));
  assert.ok(verifyTimeline(b.exportTimeline()!).ok);
  assert.deepEqual(texts(a), [], 'entries are not chat messages');
  const dump = wire.join() + JSON.stringify(s.app.logger.recent()) + JSON.stringify(s.app.rooms.adminList());
  assert.ok(wire.length > 0 && !dump.includes('TITLE-CANARY') && !dump.includes('ENTRY-CANARY'));
  // Someone who joins later gets the whole timeline, but no earlier chat.
  await h.send('earlier chat');
  const late = await guest(idOf(h), 'Late');
  await until(() => late.getState().timeline.length === 3);
  assert.deepEqual(hashes(late), hashes(h));
  assert.deepEqual(texts(late), []);
  h.leave();
  await until(() => [a, b, late].every((c) => c.getState().participants.length === 3 && c.getState().participants.some((p) => p.isHost)));
  await Promise.all([a.record('Action', 'after handover, by the new host'), b.record('Decision', 'after handover, by a member')]);
  await until(() => [a, b, late].every((c) => c.getState().timeline.length === 5));
  assert.equal(new Set([a, b, late].map((c) => c.fingerprint())).size, 1);
  assert.ok([a, b, late].every((c) => c.getState().timelineAlert === null && verifyTimeline(c.exportTimeline()!).ok));
  await assert.rejects(b.end(), code('NOT_ALLOWED'));
  a.leave();
  assert.equal(a.getState().timeline.length, 0);
  b.leave(); late.leave();
});

test('members notice when the creator alters, rewrites or breaks the timeline', async () => {
  type Inner = { commit: (id: string, from: string, kind: string, text: string) => void; transmit: (p: object, to: object[]) => Promise<unknown> };
  const h = await incidentRoom(), a = await guest(idOf(h), 'Ann'), b = await guest(idOf(h), 'Ben');
  await until(() => [a, b].every((c) => c.getState().incident));
  const inner = h as unknown as Inner, honest = inner.commit.bind(h);
  await a.record('Finding', 'true text');
  inner.commit = (id, from, kind, text) => honest(id, from, kind, `${text} (altered)`);
  await a.record('Finding', 'second');
  await until(() => [a, b].every((c) => /Entry 2 differs/.test(c.getState().timelineAlert ?? '')));
  const c = await guest(idOf(h), 'Cara');
  await until(() => c.getState().timeline.length === 2);
  const { incident, timeline } = h.getState(), others = h.getState().participants.slice(1);
  await inner.transmit({ t: 'entries', header: incident, entries: [append(incident!, [], { ...timeline[0], text: 'rewritten' })] }, others);
  await until(() => /sent again with different content/.test(c.getState().timelineAlert ?? ''));
  await inner.transmit({ t: 'entries', header: incident, entries: [{ ...timeline[1], index: 2 }] }, others);
  await until(() => /does not fit the chain/.test(c.getState().timelineAlert ?? ''));
  assert.equal(c.getState().timeline.length, 2);
  // An ordinary member cannot write entries directly.
  await (a as unknown as Inner).transmit({ t: 'entries', header: incident, entries: [append(incident!, timeline, { ...timeline[0], text: 'forged' })] }, b.getState().participants.filter((p) => p.name === 'Ben'));
  await until(() => /Ann failed verification/.test(b.getState().messages.at(-1)?.text ?? ''));
  assert.equal(b.getState().timeline.length, 2);
  [h, a, b, c].forEach((x) => x.leave());
});

test('a member who was offline catches up on missed entries; long timelines arrive in full', async (t) => {
  const r = await startServer({ resumeGraceMs: 8000, limits: { messagesPer10Sec: 1000 } });
  t.after(() => r.app.stop());
  const h = acceptAll(client(r.url)), a = client(r.url);
  await h.create({ name: 'Lead', lifetimeSec: 300, maxParticipants: 5 });
  await a.join({ name: 'Ann', roomId: idOf(h) });
  await until(() => a.getState().incident !== null);
  raw(a).io.engine.close();
  await until(() => h.getState().participants.some((p) => !p.connected));
  for (let i = 0; i < 40; i++) await h.record('Action', `${i} ${'漢'.repeat(490)}`);
  await until(() => a.getState().timeline.length === 40, 8000);
  assert.equal(a.fingerprint(), h.fingerprint());
  const late = client(r.url);
  await late.join({ name: 'Late', roomId: idOf(h) });
  await until(() => late.getState().timeline.length === 40);
  assert.equal(late.fingerprint(), h.fingerprint());
  assert.equal(late.getState().timelineAlert, null);
});

test('keys rotate for everyone during a conversation; old private keys are erased; nothing is lost', async () => {
  const fast = { rotateMs: 150, rotateAfter: 1000, graceMs: 100 };
  const [h, a, b] = [client(s.url, undefined, fast), client(s.url, undefined, fast), client(s.url, undefined, fast)];
  acceptAll(h);
  await h.create({ name: 'Host', lifetimeSec: 300, maxParticipants: 5 });
  await Promise.all([a, b].map((c, i) => c.join({ name: `G${i}`, roomId: idOf(h) })));
  await until(() => [h, a, b].every((c) => c.getState().participants.length === 3));
  const numbers = h.safetyNumber(a.getState().selfId!);
  const epochsOnWire = new Set<number>();
  raw(b).on('msg:new', (e: IncomingEnvelope) => epochsOnWire.add(e.wrap.s));
  const expected: string[] = [];
  for (let i = 0; i < 18; i++) { const c = [h, a, b][i % 3]; expected.push(`m${i}`); await c.send(`m${i}`); await wait(60); }
  await until(() => [h, a, b].every((c) => texts(c).length === 18));
  for (const c of [h, a, b]) {
    assert.deepEqual([...texts(c)].sort(), [...expected].sort());
    assert.ok(c.getState().keyChanges >= 4);
    assert.ok(!c.getState().messages.some((m) => /failed|Not delivered/.test(m.text)));
    const epochs = (c as unknown as { session: { epochs: Map<number, unknown>; epoch: number } }).session;
    assert.ok(epochs.epochs.size <= 3 && !epochs.epochs.has(1), 'the first private key is gone');
  }
  assert.ok(epochsOnWire.size >= 3);
  assert.equal(h.safetyNumber(a.getState().selfId!), numbers);
  [h, a, b].forEach((c) => c.leave());
});

test('keys also rotate after a number of messages, and a member who missed a rotation recovers', async (t) => {
  const r = await startServer({ resumeGraceMs: 8000, limits: { messagesPer10Sec: 1000 } });
  t.after(() => r.app.stop());
  const few = { rotateMs: 60_000, rotateAfter: 3, graceMs: 50 };
  const h = acceptAll(client(r.url, undefined, few)), g = client(r.url, undefined, few);
  await h.create({ name: 'Host', lifetimeSec: 300, maxParticipants: 5 });
  await g.join({ name: 'Guest', roomId: idOf(h) });
  await until(() => h.getState().participants.length === 2);
  raw(g).io.engine.close();
  await until(() => h.getState().participants.some((p) => !p.connected));
  for (let i = 0; i < 10; i++) await h.send(`offline ${i}`);
  assert.ok(h.getState().keyChanges >= 3);
  await until(() => g.getState().connection === 'connected' && h.getState().participants.every((p) => p.connected), 6000);
  await h.send('welcome back');
  await g.send('thanks');
  await until(() => texts(g).includes('welcome back') && texts(h).includes('thanks'));
});

test('a server that swaps an announced key is caught; content under identity keys is refused', async () => {
  type Inner = { session: { sealAnnouncement: (...a: unknown[]) => object; publicKey: string }; seq: number };
  const h = await host(), g = await guest(idOf(h));
  await until(() => g.getState().incident !== null);
  const hid = h.getState().selfId!, gid = g.getState().selfId!, inner = h as unknown as Inner;
  const deliver = (e: unknown) => (raw(g) as unknown as { listeners: (n: string) => ((x: unknown) => void)[] }).listeners('msg:new')[0](e);
  const failures = () => g.getState().messages.filter((m) => /failed verification/.test(m.text)).length;
  const thief = new SecureSession();
  const forged = thief.sealAnnouncement(idOf(h), hid, [{ id: gid, publicKey: (g as unknown as Inner).session.publicKey }], JSON.stringify({ t: 'key', epoch: 5, key: thief.epochKey, reply: false }), 900, Date.now());
  deliver({ from: hid, seq: forged.seq, ts: forged.ts, nonce: forged.nonce, ct: forged.ct, wrap: forged.wraps[gid] });
  assert.equal(failures(), 1);
  const chat = inner.session.sealAnnouncement(idOf(h), hid, [{ id: gid, publicKey: (g as unknown as Inner).session.publicKey }], JSON.stringify({ t: 'chat', text: 'weakly protected' }), 901, Date.now()) as typeof forged;
  deliver({ from: hid, seq: chat.seq, ts: chat.ts, nonce: chat.nonce, ct: chat.ct, wrap: chat.wraps[gid] });
  assert.equal(failures(), 2);
  assert.deepEqual(texts(g), []);
  h.leave(); g.leave();
});

test('hostile client: replay, stale time, malformed, non-member, oversized', async () => {
  const h = await host(), g = await guest(idOf(h));
  await until(() => h.getState().participants.length === 2);
  await until(() => g.getState().incident !== null); // the creator's automatic welcome has arrived
  const seen: IncomingEnvelope[] = [];
  raw(g).on('msg:new', (e) => seen.push(e));
  await h.send('one');
  await until(() => seen.length === 1);
  const gid = g.getState().selfId!;
  const env = { seq: 1, ts: Date.now(), nonce: seen[0].nonce, ct: seen[0].ct, wraps: { [gid]: seen[0].wrap } };
  const send = async (e: object, c = h) => (await raw(c).timeout(3000).emitWithAck('msg:send', e)).error?.code;
  assert.equal(await send(env), 'REPLAY_REJECTED');
  assert.equal(await send({ ...env, seq: 50, ts: Date.now() - 60_000 }), 'REPLAY_REJECTED');
  assert.equal(await send({ ...env, seq: 51, extra: 1 }), 'INVALID_PAYLOAD');
  assert.equal(await send({ ...env, seq: 52, ct: 'A'.repeat(40_000) }), 'INVALID_PAYLOAD');
  assert.equal(await send(null as never), 'INVALID_PAYLOAD');
  const badRole = await raw(g).timeout(3000).emitWithAck('room:join', { name: 'x', role: 'Administrator', publicKey: 'A'.repeat(43) + '=', roomId: idOf(h) });
  assert.equal(badRole.error.code, 'INVALID_PAYLOAD');
  // A replay that a malicious server forwards anyway is caught by the recipient.
  const mine = raw(g);
  (mine as unknown as { emitReserved: unknown; listeners: (e: string) => ((x: unknown) => void)[] }).listeners('msg:new')[0](seen[0]);
  assert.deepEqual(texts(g), ['one']);
  assert.match(g.getState().messages.at(-1)!.text, /failed verification/);
  const outsider = io(s.url, { transports: ['websocket'] });
  assert.equal((await outsider.timeout(3000).emitWithAck('msg:send', { ...env, seq: 53 })).error.code, 'NOT_A_MEMBER');
  outsider.emit('no-such-event');
  outsider.emit('msg:send', 'A'.repeat(100_000)); // above the transport cap: the connection is cut
  await until(() => outsider.disconnected);
  outsider.close();
  h.leave(); g.leave();
});

test('message flood is rate limited', async () => {
  const h = await host();
  const results = await Promise.allSettled(Array.from({ length: 30 }, (_, i) => h.send(`m${i}`)));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 20);
  h.leave();
});

test('dropped connection resumes with the same identity and keeps working', async (t) => {
  const r = await startServer({ resumeGraceMs: 8000 });
  t.after(() => r.app.stop());
  const h = acceptAll(client(r.url)), g = client(r.url);
  await h.create({ name: 'Host', lifetimeSec: 300, maxParticipants: 5 });
  await g.join({ name: 'Guest', roomId: idOf(h) });
  await until(() => h.getState().participants.length === 2);
  const gid = g.getState().selfId;
  raw(g).io.engine.close();
  await until(() => g.getState().connection === 'reconnecting');
  await until(() => g.getState().connection === 'connected', 6000);
  assert.equal(g.getState().selfId, gid);
  assert.equal(h.getState().participants.length, 2);
  await h.send('after resume');
  await until(() => texts(g).includes('after resume'));
});

test('a long absence releases the place', async () => {
  const h = await host(), g = await guest(idOf(h));
  await until(() => h.getState().participants.length === 2);
  raw(g).io.reconnection(false);
  raw(g).io.engine.close();
  await until(() => h.getState().participants.length === 1);
  h.leave();
  g.leave(); // clears its local expiry timer
});

test('foreign origins and excess connections are refused; admin is not on the public port', async (ctx) => {
  const bad = io(s.url, { transports: ['websocket'], extraHeaders: { origin: 'https://evil.example' }, reconnection: false });
  await new Promise<void>((ok, fail) => { bad.on('connect_error', () => ok()); bad.on('connect', () => fail(new Error('connected'))); });
  let stopped = false;
  const t = await startServer({ limits: { maxConnectionsPerIp: 2, createPerMinutePerIp: 1 } });
  ctx.after(() => (stopped ? undefined : t.app.stop()));
  const socks = [0, 1, 2].map(() => io(t.url, { transports: ['websocket'], reconnection: false, forceNew: true }));
  await wait(400);
  assert.equal(socks.filter((x) => x.connected).length, 2);
  socks.forEach((x) => x.close());
  await wait(100);
  const c1 = client(t.url), c2 = client(t.url);
  await c1.create({ name: 'a', lifetimeSec: 300, maxParticipants: 2 });
  await assert.rejects(c2.create({ name: 'a', lifetimeSec: 300, maxParticipants: 2 }), code('RATE_LIMITED'));
  stopped = true;
  await t.app.stop();
  await until(() => c1.getState().closeReason === 'server_shutdown');
  for (const p of ['/api/admin/snapshot', '/admin.html']) assert.equal((await fetch(s.url + p)).status, 404);
  const health = await fetch(`${s.url}/api/health`);
  assert.match(health.headers.get('content-security-policy')!, /frame-ancestors 'none'/);
  assert.equal(health.headers.get('access-control-allow-origin'), null);
});
