import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import test, { after, before } from 'node:test';
import { hashPassword } from '../server/password.js';
import { client, startServer, until } from './helpers.js';

const PASSWORD = randomBytes(12).toString('hex'); // generated per run, never stored
let s: Awaited<ReturnType<typeof startServer>>;
let exit: number | null = null;
let cookie = '';
before(async () => { s = await startServer({ adminUsername: 'tester', adminPasswordHash: await hashPassword(PASSWORD) }, (c) => { exit = c; }); });
after(async () => { if (exit === null) await s.app.stop(); });

const call = (path: string, body?: object, headers: Record<string, string> = { 'X-QSSR-Admin': '1' }) =>
  fetch(`${s.adminUrl}/api/admin/${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', cookie, ...headers }, body: body && JSON.stringify(body) });

test('nothing is readable without signing in', async () => {
  for (const p of ['snapshot', 'logs']) assert.equal((await call(p)).status, 401);
  assert.equal((await call('action', { action: 'stop', password: PASSWORD })).status, 401);
  assert.equal((await call('login', { username: 'tester', password: PASSWORD }, {})).status, 403, 'custom header required');
});
test('admin API is disabled when no credentials are configured', async () => {
  const t = await startServer({ adminUsername: '', adminPasswordHash: '' });
  assert.equal((await fetch(`${t.adminUrl}/api/admin/snapshot`)).status, 503);
  await t.app.stop();
});
test('unknown Host headers are refused (DNS rebinding)', async () => {
  const status = await new Promise((ok) => http.get(`${s.adminUrl}/`, { headers: { host: 'evil.example' } }, (r) => { r.resume(); ok(r.statusCode); }));
  assert.equal(status, 403);
});
test('sign-in sets a hardened cookie and unlocks the snapshot', async () => {
  assert.equal((await call('login', { username: 'tester', password: 'wrong' })).status, 401);
  const r = await call('login', { username: 'tester', password: PASSWORD });
  assert.equal(r.status, 200);
  const set = r.headers.get('set-cookie')!;
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Strict/);
  cookie = set.split(';')[0];
  assert.equal((await call('snapshot')).status, 200);
});
test('dashboard data exposes no full room ID, name, key or credential', async () => {
  const c = client(s.url);
  await c.create({ name: 'NAME-CANARY', lifetimeSec: 300, maxParticipants: 5 });
  await c.send('TEXT-CANARY');
  const dump = (await (await call('snapshot')).text()) + (await (await call('logs')).text());
  const { room, participants } = c.getState();
  for (const secret of [room!.id, 'NAME-CANARY', 'TEXT-CANARY', participants[0].publicKey, PASSWORD, 'scrypt:']) assert.ok(!dump.includes(secret), secret);
  const snap = await (await call('snapshot')).json();
  assert.equal(snap.rooms[0].participants, 1);
  assert.ok(snap.system.ramTotal > 0 && snap.simulated === false);

  const end = { action: 'end_room', ref: snap.rooms[0].ref, createdAt: snap.rooms[0].createdAt };
  assert.equal((await call('action', { ...end, password: 'wrong' })).status, 401, 'password required again');
  assert.equal(c.getState().phase, 'active');
  assert.equal((await call('action', { ...end, password: PASSWORD })).status, 200);
  await until(() => c.getState().closeReason === 'ended_by_admin');
});
test('reload applies new limits', async () => {
  process.env.MAX_ROOMS = '7';
  assert.equal((await call('action', { action: 'reload', password: PASSWORD })).status, 200);
  assert.equal(s.config.limits.maxRooms, 7);
  delete process.env.MAX_ROOMS;
});
test('restart exits with the supervisor code', async () => {
  assert.equal((await call('action', { action: 'restart', password: PASSWORD })).status, 200);
  await until(() => exit !== null);
  assert.equal(exit, 75);
});
test('lockout after five failures, even with the right password', async () => {
  const t = await startServer({ adminUsername: 'tester', adminPasswordHash: await hashPassword(PASSWORD) });
  const login = (password: string) => fetch(`${t.adminUrl}/api/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-QSSR-Admin': '1' }, body: JSON.stringify({ username: 'tester', password }) });
  for (let i = 0; i < 5; i++) assert.equal((await login('wrong')).status, 401);
  assert.equal((await login(PASSWORD)).status, 429);
  await t.app.stop();
});
