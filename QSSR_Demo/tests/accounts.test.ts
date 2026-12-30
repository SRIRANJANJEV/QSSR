import assert from 'node:assert/strict';
import fs from 'node:fs';
import test, { after, before } from 'node:test';
import { Accounts } from '../server/accounts.js';
import { sha256 } from '../server/rooms.js';
import { acceptAll, client, startServer, tempAccounts, texts, until } from './helpers.js';

let s: Awaited<ReturnType<typeof startServer>>;
before(async () => { s = await startServer(); });
after(() => s.app.stop());
const code = (c: string) => (e: unknown) => (e as { code: string }).code === c;
/** An active member, as if the passkey step had succeeded. The browser test covers the real passkey step. */
const member = (accounts: Accounts, name: string) => {
  const c = accounts.invite(name, 'Legal'), a = accounts.byCode(c)!;
  assert.ok(accounts.enroll(a.id, sha256(c), { id: `cred-${a.id}`, publicKey: 'AA', counter: 0 }));
  return { id: a.id, cookie: `x=1; qssr_session=${accounts.startSession(a.id).token}` };
};
const post = (path: string, body: object, headers: Record<string, string> = { 'X-QSSR': '1' }) =>
  fetch(`${s.url}/api/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('invitations work once, expire with a new link, and survive a restart; secrets are not on disk', () => {
  const file = tempAccounts(), x = new Accounts(file);
  const first = x.invite('Ann', 'Legal'), id = x.byCode(first)!.id, second = x.newLink(id)!;
  assert.equal(x.byCode(first), undefined);
  assert.ok(x.byCode(second));
  assert.ok(!fs.readFileSync(file, 'utf8').includes(second));
  const y = new Accounts(file);
  assert.ok(y.enroll(id, sha256(second), { id: 'c', publicKey: 'AA', counter: 0 }));
  assert.equal(y.enroll(id, sha256(second), { id: 'evil', publicKey: 'AA', counter: 0 }), false);
  assert.equal(y.byCode(second), undefined);
  const token = y.startSession(id).token;
  assert.ok(!fs.readFileSync(file, 'utf8').includes(token));
  assert.equal(new Accounts(file).list()[0].status, 'active');
  assert.equal(y.fromCookie(`qssr_session=${token}`)!.name, 'Ann');
  y.revoke(id);
  assert.equal(y.fromCookie(`qssr_session=${token}`), undefined);
  assert.equal(new Accounts(file).list().length, 0);
});

test('members appear under their account name and role; guests cannot claim to be members', async () => {
  const m = member(s.app.accounts, 'Ann Member');
  const h = acceptAll(client(s.url)), a = client(s.url, m.cookie), g = client(s.url, 'qssr_session=forged');
  await h.create({ name: 'Host', lifetimeSec: 300, maxParticipants: 5 });
  await a.join({ name: 'Someone Else', role: 'Incident lead', roomId: h.getState().room!.id });
  await g.join({ name: 'Ann Member', roomId: h.getState().room!.id });
  await until(() => h.getState().participants.length === 3);
  assert.ok(h.getState().participants[0].isHost);
  assert.deepEqual(h.getState().participants.map((p) => [p.name, p.role, p.member]), [['Host', 'Incident lead', false], ['Ann Member', 'Legal', true], ['Ann Member', 'SOC analyst', false]]);

  await h.send('before removal');
  await until(() => texts(a).includes('before removal'));
  s.app.accounts.revoke(m.id);
  await until(() => a.getState().closeReason === 'access_revoked' && h.getState().participants.length === 2);
  assert.ok(!JSON.stringify(s.app.logger.recent()).includes('Ann Member'));
  h.leave(); g.leave();
});

test('the host role goes to a signed-in member before a guest who has been there longer', async () => {
  const m = member(s.app.accounts, 'Cara Member');
  const h = acceptAll(client(s.url)), g = client(s.url), a = client(s.url, m.cookie);
  await h.create({ name: 'Host', lifetimeSec: 300, maxParticipants: 5 });
  const roomId = h.getState().room!.id;
  await g.join({ name: 'Early guest', roomId });
  await a.join({ name: 'x', roomId });
  h.leave();
  await until(() => g.getState().participants.length === 2 && g.getState().participants.some((p) => p.isHost));
  assert.equal(g.getState().participants.find((p) => p.isHost)!.name, 'Cara Member');
  a.leave(); g.leave();
});

test('with SIGN_IN=required, only members can create, join or learn whether a room exists', async (t) => {
  const r = await startServer({ signInRequired: true });
  t.after(() => r.app.stop());
  const m = member(r.app.accounts, 'Ann'), h = client(r.url, m.cookie);
  await assert.rejects(client(r.url).create({ name: 'x', lifetimeSec: 300, maxParticipants: 5 }), code('SIGN_IN_REQUIRED'));
  await h.create({ name: 'x', lifetimeSec: 300, maxParticipants: 5 });
  for (const roomId of [h.getState().room!.id, 'QS-0000-0000-0000-0000']) await assert.rejects(client(r.url).join({ name: 'x', roomId }), code('SIGN_IN_REQUIRED'));
  h.leave();
});

test('sign-in API refuses missing headers, bad codes, reused challenges and unknown passkeys', async () => {
  assert.equal((await post('login/options', {}, {})).status, 403);
  assert.equal((await post('enroll/options', { code: 'wrong' })).status, 404);
  const inv = s.app.accounts.invite('Ben', 'Legal');
  const o = await (await post('enroll/options', { code: inv })).json();
  assert.equal(o.name, 'Ben');
  assert.equal(o.options.authenticatorSelection.userVerification, 'required');
  assert.equal((await post('enroll/verify', { flowId: o.flowId, response: {} })).status, 400);
  assert.equal((await post('enroll/verify', { flowId: o.flowId, response: {} })).status, 400, 'challenge used up');
  assert.ok(s.app.accounts.byCode(inv), 'a failed attempt does not use up the invitation');
  const l = await (await post('login/options', {})).json();
  assert.equal((await post('login/verify', { flowId: l.flowId, response: { id: 'nope' } })).status, 401);
  assert.deepEqual(await (await fetch(`${s.url}/api/auth/session`)).json(), { account: null, required: false });
});
test('a mistyped SIGN_IN setting stops the server instead of allowing guests', async () => {
  const { loadConfig } = await import('../server/config.js');
  process.env.SIGN_IN = 'requird';
  try { assert.throws(() => loadConfig(), /must be one of/); } finally { delete process.env.SIGN_IN; }
});
