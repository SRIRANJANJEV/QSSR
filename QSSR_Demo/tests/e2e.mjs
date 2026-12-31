/**
 * Browser check of both modes. Needs `npm run build` first and Google Chrome (or set BROWSER_CHANNEL=msedge).
 * Screenshots go to docs/screenshots. The live room really runs for 60 seconds, so this takes about 70 s.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { hashPassword } from '../dist-server/server/password.js';

const LIVE = 'http://localhost:3101', ADMIN = 'http://localhost:3102', DEMO = 'http://localhost:5199';
const PASSWORD = randomBytes(12).toString('hex');
const SHOTS = 'docs/screenshots';
fs.mkdirSync(SHOTS, { recursive: true });

const env = { ...process.env, QSSR_ENV_FILE: 'tests/none.env', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'qssr-e2e-')) };
const server = spawn(process.execPath, ['dist-server/server/supervisor.js'], { stdio: 'ignore', env: { ...env, PORT: '3101', ADMIN_PORT: '3102', HOST: '127.0.0.1', ADMIN_USERNAME: 'tester', ADMIN_PASSWORD_HASH: await hashPassword(PASSWORD) } });
process.env.npm_lifecycle_event = 'demo';
const { createServer } = await import('vite');
const vite = await createServer({ server: { port: 5199, strictPort: true }, logLevel: 'error' });
await vite.listen();
const up = async (u) => { for (let i = 0; i < 60; i++) { try { if ((await fetch(u)).ok) return; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 200)); } throw new Error(`${u} did not start`); };
await up(`${LIVE}/api/health`);

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });
const problems = [], passed = [];
const ok = (name) => { passed.push(name); console.log(`  ok  ${name}`); };
async function page(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 1.5, ...opts });
  const p = await ctx.newPage();
  p.setDefaultTimeout(15_000);
  p.on('pageerror', (e) => problems.push(`${p.url()}: ${e.message}`));
  // The restart check stops the backend on purpose while the dashboard keeps polling it.
  const restarting = (m) => p.url().startsWith(ADMIN) && m.text().includes('ERR_CONNECTION_REFUSED');
  p.on('console', (m) => { if (!restarting(m) && m.type() === 'error' && !/status of (401|404|503)/.test(m.text())) problems.push(`${p.url()}: ${m.text()}`); });
  return p;
}
const shot = (p, name) => p.screenshot({ path: `${SHOTS}/${name}.png` });
const noSideScroll = async (p, where) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${where} scrolls sideways`);
const text = (p, t) => p.getByText(t).filter({ visible: true }).first().waitFor();

async function demoUser() {
  const p = await page();
  await p.clock.install();
  await p.goto(DEMO);
  await text(p, 'DEMO MODE: simulated data');
  await shot(p, 'landing-demo');
  await p.goto(`${DEMO}/security`);
  await text(p, 'You are in demo mode');
  await p.goto(`${DEMO}/join`);
  for (const [id, title] of [['QS-0000-0000-0000-0000', 'Invalid room ID.'], ['QS-DEM0-EXP1-RED0-0002', 'Room expired.'], ['QS-DEM0-MAXX-R00M-0020', 'Room full.'], ['QS-DEM0-NETW-FA1T-0003', 'Connection failed.'], ['nonsense', 'Invalid room ID.']]) {
    await p.getByLabel('Display name').fill('Presenter');
    await p.getByLabel('Your role').selectOption('SOC analyst');
    await p.getByLabel('Room ID', { exact: true }).fill(id);
    await p.getByRole('button', { name: 'Join secure room' }).click();
    await p.clock.runFor(600);
    await p.getByRole('alert').getByText(title).waitFor();
  }
  ok('demo: all four join errors');
  await p.getByRole('link', { name: /home/ }).click();
  await p.getByRole('link', { name: 'CREATE SECURE ROOM' }).click();
  assert.equal(await p.getByLabel('Room lifetime').inputValue(), '300');
  assert.equal(await p.getByLabel('Maximum participants').inputValue(), '20');
  await p.getByLabel(/Incident name/).fill('INC-1042 Ransomware triage');
  await p.getByLabel('Severity').selectOption('Critical');
  await shot(p, 'create-room');
  await p.getByLabel('Display name').fill('Security Manager 1');
  await p.getByLabel('Your role').selectOption('SOC analyst');
  await p.getByRole('button', { name: 'Create secure room' }).click();
  await p.clock.runFor(400);
  await text(p, 'Your room is open');
  await shot(p, 'room-created-demo');
  await p.getByRole('link', { name: 'Enter room' }).click();
  await p.clock.runFor(6000);
  await text(p, '(External specialist) wants to join');
  await shot(p, 'join-request-demo');
  await p.getByRole('button', { name: 'Accept External Specialist 2' }).click();
  await p.clock.runFor(42_000);
  await text(p, '18 / 20');
  await p.getByRole('textbox', { name: 'Message' }).fill('Good work. Next update in five minutes.');
  await p.getByRole('textbox', { name: 'Message' }).press('Enter');
  await text(p, 'Simulated, not encrypted');
  await shot(p, 'room-demo');
  ok('demo: create, 18 participants, simulated chat');
  await p.getByRole('button', { name: /^Timeline/ }).click();
  await text(p, 'Finance file server isolated');
  await p.getByRole('button', { name: 'Decision' }).click();
  await p.getByRole('textbox', { name: 'Timeline entry' }).fill('Keep payroll paused until the review is done.');
  await p.getByRole('button', { name: 'Record entry' }).click();
  await p.getByRole('region', { name: 'Recorded entries' }).getByText('Keep payroll paused').waitFor();
  await shot(p, 'timeline-demo');
  await p.clock.runFor(228_000);
  await text(p, 'This room is about to close');
  await p.waitForTimeout(500); // real time for the progress bar transition
  await shot(p, 'room-expiring-demo');
  await p.clock.runFor(30_000);
  await text(p, 'This room has expired');
  await shot(p, 'room-expired-demo');
  ok('demo: countdown, expiring warning, expired screen');
  await p.goto(`${DEMO}/join#QS-DEM0-SAFE-R00M-0001`);
  await p.getByLabel('Display name').fill('Guest');
  await p.getByLabel('Your role').selectOption('SOC analyst');
  await p.getByRole('button', { name: 'Join secure room' }).click();
  await p.clock.runFor(600);
  await text(p, 'Waiting for the room creator');
  await shot(p, 'join-waiting-demo');
  await p.getByRole('button', { name: 'Stop waiting' }).click();
  await p.getByRole('button', { name: 'Join secure room' }).click();
  await p.clock.runFor(600);
  await text(p, 'Waiting for the room creator');
  await p.clock.runFor(3000);
  await text(p, 'until this room expires');
  ok('demo: guest waits, can stop waiting, enters when accepted');
}

async function demoAdmin() {
  const p = await page();
  await p.goto(`${DEMO}/admin.html?mode=demo`);
  await text(p, 'every number on this dashboard is simulated');
  await p.waitForTimeout(300);
  await shot(p, 'admin-overview-demo');
  for (const [name, expect] of [['Active rooms', 'Room IDs are masked'], ['Team accounts', 'Invite a team member'], ['System monitoring', 'Memory utilization'], ['Security monitoring', 'Rate-limit events'], ['Server logs', 'server_started'], ['Network status', 'Listeners'], ['Privacy architecture', 'cannot view plaintext'], ['Server settings', 'Stop backend']]) {
    await p.getByRole('link', { name }).click();
    await text(p, expect);
    await shot(p, `admin-${name.toLowerCase().replaceAll(' ', '-')}-demo`);
  }
  await p.getByRole('link', { name: 'Active rooms' }).click();
  await p.getByRole('button', { name: 'End room' }).first().click();
  await p.getByRole('dialog').getByRole('button', { name: 'End room' }).click();
  await p.getByRole('cell', { name: 'ended' }).waitFor();
  ok('demo: all nine control center pages, simulated room termination');
}

async function live() {
  const a = await page(), b = await page(), adm = await page();
  await a.goto(LIVE);
  await text(a, 'LIVE: connected to a QSSR server');
  await shot(a, 'landing-live');
  await a.goto(`${LIVE}/create`);
  await a.getByLabel('Display name').fill('Sriranjan');
  await a.getByLabel('Your role').selectOption('SOC analyst');
  await a.getByLabel(/Incident name/).fill('INC-7 E2E-TITLE');
  await a.getByLabel('Room lifetime').selectOption('60');
  await a.getByRole('button', { name: 'Create secure room' }).click();
  const id = await a.getByTestId('room-id').innerText();
  const opened = Date.now();
  await a.getByRole('link', { name: 'Enter room' }).click();
  await b.goto(`${LIVE}/join#${id}`);
  await b.getByLabel('Display name').fill('Saran');
  await b.getByLabel('Your role').selectOption('SOC analyst');
  await b.getByRole('button', { name: 'Join secure room' }).click();
  await text(b, 'Waiting for the room creator');
  await a.getByRole('button', { name: 'Decline Saran' }).click();
  await b.getByRole('alert').getByText('Request declined.').waitFor();
  await b.getByRole('button', { name: 'Join secure room' }).click();
  await a.getByRole('button', { name: 'Accept Saran' }).click();
  await b.waitForURL('**/room');
  ok('live: declined, asked again, accepted');
  await text(a, '2 / 20');
  await a.getByRole('textbox', { name: 'Message' }).pressSequentially('Server FS-02 isolated.', { delay: 15 });
  await text(b, 'Sriranjan is typing');
  await a.getByRole('textbox', { name: 'Message' }).press('Enter');
  await text(b, 'Server FS-02 isolated.');
  await b.getByRole('textbox', { name: 'Message' }).fill('Confirmed. Starting the memory capture now.');
  await b.getByRole('button', { name: 'Send' }).click();
  await text(a, 'Starting the memory capture');
  ok('live: create, join by invitation link, typing, encrypted chat both ways');
  await a.locator('header').getByText('INC-7 E2E-TITLE').waitFor();
  await b.locator('header').getByText('INC-7 E2E-TITLE').waitFor();
  for (const x of [a, b]) await x.getByRole('button', { name: /^Timeline/ }).click();
  for (const [x, kind, entry] of [[a, 'Decision', 'Isolate FS-02 now'], [b, 'Action', 'Memory capture started']]) {
    await x.getByRole('button', { name: kind }).click();
    await x.getByRole('textbox', { name: 'Timeline entry' }).fill(entry);
    await x.getByRole('button', { name: 'Record entry' }).click();
    for (const y of [a, b]) await y.getByRole('region', { name: 'Recorded entries' }).getByText(entry).waitFor();
  }
  const print = await b.getByTestId('fingerprint').innerText();
  assert.equal(await a.getByTestId('fingerprint').innerText(), print);
  const [download] = await Promise.all([b.waitForEvent('download'), b.getByRole('button', { name: 'Export' }).click()]);
  const exported = fs.readFileSync(await download.path(), 'utf8');
  await shot(a, 'timeline-live');
  const v = await page();
  await v.goto(`${LIVE}/verify`);
  const give = (body) => v.getByLabel('Timeline file').setInputFiles({ name: 'timeline.json', mimeType: 'application/json', buffer: Buffer.from(body) });
  await give(exported);
  await text(v, 'Consistent, but not yet confirmed.');
  await v.getByLabel('Fingerprint you noted').fill(print);
  await text(v, 'Unchanged.');
  await shot(v, 'verify-ok');
  await give(exported.replace('Isolate FS-02 now', 'Leave FS-02 running'));
  await text(v, 'The chain breaks at entry 1.');
  await shot(v, 'verify-changed');
  await v.close();
  for (const x of [a, b]) await x.getByRole('button', { name: /^People/ }).click();
  ok('live: shared timeline, same fingerprint, export verified, edited file detected');
  await a.getByRole('button', { name: /Saran/ }).click();
  await b.getByRole('button', { name: /Sriranjan/ }).click();
  assert.equal(await a.getByTestId('safety').innerText(), await b.getByTestId('safety').innerText());
  await a.getByRole('button', { name: 'It matches' }).click();
  await a.getByRole('button', { name: 'What the server saw' }).last().click();
  await shot(a, 'room-live');
  ok('live: safety numbers match in two browsers');

  await adm.goto(ADMIN);
  await adm.getByLabel('Username').fill('tester');
  await adm.getByLabel('Password').fill('wrong');
  await adm.getByRole('button', { name: 'Sign in' }).click();
  await text(adm, 'Incorrect username or password');
  await adm.getByLabel('Password').fill(PASSWORD);
  await adm.getByRole('button', { name: 'Sign in' }).click();
  await text(adm, 'LIVE: measured on this server');
  await text(adm, '2 / 20');
  const seen = await adm.locator('body').innerText();
  assert.ok(!seen.includes(id) && !seen.includes('FS-02') && !seen.includes('Saran') && !seen.includes('E2E-TITLE'));
  ok('live: admin sign-in; dashboard shows the room but no full ID, name or message');

  await a.getByText('This room is about to close').waitFor({ timeout: 40_000 });
  await a.waitForURL('**/expired', { timeout: 65_000 });
  await b.waitForURL('**/expired');
  assert.ok(Math.abs(Date.now() - opened - 60_000) < 2500, 'expired on time');
  await b.goto(`${LIVE}/join#${id}`);
  await b.getByLabel('Display name').fill('Late');
  await b.getByLabel('Your role').selectOption('SOC analyst');
  await b.getByRole('button', { name: 'Join secure room' }).click();
  await b.getByRole('alert').getByText('Room expired.').waitFor();
  ok('live: real 60 s expiry in both browsers, rejoin refused');

  await adm.getByRole('link', { name: 'Server settings' }).click();
  await adm.getByRole('button', { name: 'Restart backend' }).click();
  await adm.getByRole('dialog').getByLabel(/Confirm/).fill(PASSWORD);
  await adm.getByRole('dialog').getByRole('button', { name: 'Restart backend' }).click();
  await adm.getByRole('heading', { name: 'Administrator sign-in' }).waitFor(); // sessions do not survive a restart
  await up(`${LIVE}/api/health`);
  ok('live: restart from the dashboard, supervisor brings the backend back');
}

/** Real passkeys, held by Chrome's built-in virtual authenticator. */
async function members() {
  const adm = await page(), m = await page(), g = await page();
  const cdp = await m.context().newCDPSession(m);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await adm.goto(ADMIN);
  await adm.getByLabel('Username').fill('tester');
  await adm.getByLabel('Password').fill(PASSWORD);
  await adm.getByRole('button', { name: 'Sign in' }).click();
  await adm.getByRole('link', { name: 'Team accounts' }).click();
  await adm.getByLabel('Name', { exact: true }).fill('Rithik CR');
  await adm.getByLabel('Role').selectOption('Technical lead');
  await adm.getByRole('button', { name: 'Create invitation' }).click();
  await adm.getByLabel(/Confirm/).fill(PASSWORD);
  await adm.getByRole('dialog').getByRole('button', { name: 'Create invitation' }).click();
  const url = await adm.getByTestId('enroll-url').innerText();
  assert.match(url, /^http:\/\/localhost:3101\/enroll#[\w-]{27}$/);
  await adm.getByRole('button', { name: 'Done' }).click();

  await m.goto(url);
  await text(m, 'Welcome, Rithik CR');
  await shot(m, 'enroll');
  await m.getByRole('button', { name: 'Create passkey' }).click();
  await m.getByRole('button', { name: 'Sign out' }).waitFor();
  await g.goto(url);
  await text(g, 'This invitation is not valid.');
  await m.getByRole('button', { name: 'Sign out' }).click();
  await m.getByRole('link', { name: 'Sign in' }).click();
  await m.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await m.getByRole('button', { name: 'Sign out' }).waitFor();
  ok('live: invitation, passkey created, link works once, sign out and sign in');

  await m.goto(`${LIVE}/create`);
  await text(m, 'Rithik CR, Technical lead');
  await shot(m, 'create-member');
  await m.getByRole('button', { name: 'Create secure room' }).click();
  const id = await m.getByTestId('room-id').innerText();
  await m.getByRole('link', { name: 'Enter room' }).click();
  await g.goto(`${LIVE}/join#${id}`);
  await g.getByLabel('Display name').fill('Rithik CR'); // a guest using a member's name
  await g.getByLabel('Your role').selectOption('Technical lead');
  await g.getByRole('button', { name: 'Join secure room' }).click();
  const request = m.getByRole('region', { name: 'Requests to join' });
  await request.getByText('Guest', { exact: true }).waitFor();
  await shot(m, 'request-guest');
  await m.getByRole('button', { name: /^Accept/ }).click();
  await g.locator('aside').getByText('Team member', { exact: true }).waitFor();
  await g.locator('aside').getByText('Guest', { exact: true }).waitFor();
  await shot(g, 'room-member-and-guest');
  ok('live: member and guest are told apart, even with the same name');

  await adm.getByRole('cell', { name: 'Active' }).waitFor();
  await shot(adm, 'admin-team');
  await adm.getByRole('button', { name: 'Remove Rithik CR' }).click();
  await adm.getByLabel(/Confirm/).fill(PASSWORD);
  await adm.getByRole('dialog').getByRole('button', { name: 'Remove member' }).click();
  await text(m, 'Your access was removed');
  await m.goto(`${LIVE}/signin`);
  await m.getByRole('button', { name: 'Sign in with a passkey' }).click();
  await text(m, 'does not belong to an active team account');
  ok('live: removed member leaves the room at once and cannot sign in again');
}

async function phone() {
  const p = await page({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  for (const path of ['/', '/create', '/join', '/security', '/verify']) { await p.goto(DEMO + path); await p.getByRole('heading', { level: 1 }).waitFor(); await noSideScroll(p, path); }
  await shot(p, 'phone-security');
  await p.goto(DEMO); await shot(p, 'phone-landing');
  await p.goto(`${DEMO}/create`);
  await p.getByLabel('Display name').fill('Phone');
  await p.getByLabel('Your role').selectOption('SOC analyst');
  await p.getByRole('button', { name: 'Create secure room' }).click();
  await p.getByRole('link', { name: 'Enter room' }).click();
  await p.waitForTimeout(9500);
  await noSideScroll(p, 'room');
  await shot(p, 'phone-room');
  await p.getByRole('button', { name: /show list/ }).click();
  await p.getByRole('heading', { name: 'Participants' }).waitFor();
  await p.getByRole('button', { name: /^Timeline/ }).last().click();
  await p.getByRole('textbox', { name: 'Timeline entry' }).waitFor();
  await noSideScroll(p, 'timeline');
  await shot(p, 'phone-timeline');
  await p.goto(`${DEMO}/admin.html?mode=demo`);
  for (const name of ['Active rooms', 'Team accounts', 'System monitoring', 'Server logs', 'Privacy architecture', 'Server settings']) {
    await p.getByRole('button', { name: 'Menu' }).click();
    await p.getByRole('link', { name }).click();
    await noSideScroll(p, name);
  }
  await shot(p, 'phone-admin');
  ok('phone width: no sideways scrolling, participant list and menu work');
}

/** From a small phone to a large monitor: nothing runs off the screen and the room's controls stay in reach. */
async function sizes() {
  await Promise.all([[320, 568], [844, 390], [768, 1024], [1024, 768], [2560, 1440]].map(async ([width, height]) => {
    const p = await page({ viewport: { width, height }, deviceScaleFactor: 1 });
    const at = `${width}x${height}`;
    const inside = async (loc, what) => {
      const b = await loc.boundingBox();
      assert.ok(b && b.x >= 0 && b.y >= 0 && b.x + b.width <= width + 0.5 && b.y + b.height <= height + 0.5, `${what} is off the screen at ${at}: ${JSON.stringify(b)}`);
    };
    for (const path of ['/', '/join', '/security', '/verify', '/create']) { await p.goto(DEMO + path); await p.getByRole('heading', { level: 1 }).waitFor(); await noSideScroll(p, `${path} at ${at}`); }
    await p.getByLabel(/Incident name/).fill('INC-1042 Ransomware triage in the finance department');
    await p.getByLabel('Display name').fill('Presenter');
    await p.getByLabel('Your role').selectOption('SOC analyst');
    await p.getByRole('button', { name: 'Create secure room' }).click();
    await p.getByRole('link', { name: 'Enter room' }).click();
    await p.getByRole('button', { name: /^Accept/ }).waitFor();
    await noSideScroll(p, `room at ${at}`);
    for (const name of ['Leave', 'Send', /^End/, /^Accept/]) await inside(p.getByRole('button', { name }), String(name));
    await inside(p.getByTestId('timer'), 'timer');
    const log = await p.getByRole('log').boundingBox();
    assert.ok(log.height >= 90, `only ${log.height}px left for messages at ${at}`);
    await p.goto(`${DEMO}/admin.html?mode=demo`);
    await text(p, 'Service status');
    await noSideScroll(p, `control center at ${at}`);
    const clipped = await p.evaluate(() => [...document.querySelectorAll('main section, main table')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5 || e.scrollWidth > e.clientWidth + 1).length);
    assert.equal(clipped, 0, `cards cut off at ${at}`);
  }));
  ok('five screen sizes, 320 to 2560 px: nothing cut off, room controls in reach');
}

const results = await Promise.allSettled([demoUser(), demoAdmin(), live(), members(), phone(), sizes()]);
await browser.close();
await vite.close();
if (process.platform === 'win32') spawn('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' }); else server.kill('SIGTERM');
const failed = results.filter((r) => r.status === 'rejected');
failed.forEach((r) => console.error('FAILED', r.reason));
problems.forEach((p) => console.error('PAGE ERROR', p));
console.log(`${passed.length} browser checks passed, ${failed.length} flows failed, ${problems.length} page errors`);
process.exit(failed.length || problems.length ? 1 : 0);
