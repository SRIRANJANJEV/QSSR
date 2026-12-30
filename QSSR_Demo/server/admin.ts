import { randomBytes } from 'node:crypto';
import os from 'node:os';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { Server } from 'socket.io';
import { z } from 'zod';
import { MAX_NAME_LENGTH, ROLES, type AdminSnapshot } from '../shared/protocol.js';
import type { Accounts } from './accounts.js';
import { relyingParty } from './auth.js';
import { reloadLimits, type Config } from './config.js';
import { WindowLimiter, type Counters } from './limits.js';
import type { Logger } from './logger.js';
import type { Metrics } from './metrics.js';
import { verifyPassword } from './password.js';
import { sha256, type RoomManager } from './rooms.js';

const SESSION_MS = 30 * 60_000;
const MAX_FAILURES = 5;

export interface AdminDeps {
  config: Config; rooms: RoomManager; counters: Counters; logger: Logger; metrics: Metrics; io: Server; accounts: Accounts;
  shutdown: (exitCode: number) => void;
}

export function adminRouter({ config, rooms, counters, logger, metrics, io, accounts, shutdown }: AdminDeps) {
  const router = express.Router();
  const sessions = new Map<string, number>(); // sha256(token) -> expiry
  const failures = new WindowLimiter(15 * 60_000);
  const startedAt = Date.now();
  const configured = Boolean(config.adminUsername && config.adminPasswordHash);

  const cookie = (req: Request) => /(?:^|;\s*)qssr_admin=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];
  const valid = (req: Request) => {
    const token = cookie(req);
    if (!token) return false;
    const key = sha256(token), until = sessions.get(key);
    if (until && until > Date.now()) return true;
    sessions.delete(key);
    return false;
  };
  const checkPassword = async (req: Request, res: Response, username: string, password: string) => {
    const ip = req.socket.remoteAddress ?? 'unknown';
    if (failures.isOver(ip, MAX_FAILURES)) {
      counters.rateLimited++;
      logger.log('SECURITY', 'admin_login_locked', { ip });
      res.status(429).json({ error: 'Too many failed attempts. Try again in 15 minutes.' });
      return false;
    }
    const passwordOk = await verifyPassword(password, config.adminPasswordHash);
    if (passwordOk && username === config.adminUsername) { failures.clear(ip); return true; }
    failures.take(ip, MAX_FAILURES);
    counters.failedAdminLogins++;
    logger.log('SECURITY', 'admin_login_failed', { ip });
    res.status(401).json({ error: 'Incorrect username or password.' });
    return false;
  };

  router.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    // A custom header cannot be sent cross-site without CORS approval, which this API never grants.
    if (req.method !== 'GET' && req.headers['x-qssr-admin'] !== '1') { res.status(403).json({ error: 'Missing request header.' }); return; }
    if (!configured) { res.status(503).json({ error: 'Administrator access is not configured. Run: npm run admin:setup' }); return; }
    next();
  });
  router.use(express.json({ limit: '4kb' }));

  router.post('/login', async (req, res) => {
    const body = z.strictObject({ username: z.string().max(64), password: z.string().max(256) }).safeParse(req.body);
    if (!body.success) { counters.invalidRequests++; res.status(400).json({ error: 'Invalid request.' }); return; }
    if (!(await checkPassword(req, res, body.data.username, body.data.password))) return;
    const token = randomBytes(32).toString('base64url');
    sessions.set(sha256(token), Date.now() + SESSION_MS);
    logger.log('SECURITY', 'admin_login_ok', {});
    res.cookie('qssr_admin', token, { httpOnly: true, sameSite: 'strict', secure: req.headers['x-forwarded-proto'] === 'https', maxAge: SESSION_MS, path: '/api/admin' });
    res.json({ ok: true });
  });

  router.use((req, res, next) => { if (valid(req)) next(); else res.status(401).json({ error: 'Sign in required.' }); });

  router.post('/logout', (req, res) => { sessions.delete(sha256(cookie(req)!)); res.clearCookie('qssr_admin', { path: '/api/admin' }).json({ ok: true }); });

  router.get('/snapshot', (_req, res) => {
    const clients = [...io.sockets.sockets.values()];
    const ws = clients.filter((s) => s.conn.transport.name === 'websocket').length;
    const L = config.limits;
    const snapshot: AdminSnapshot = {
      simulated: false, now: Date.now(),
      status: {
        backend: { state: 'online', detail: `Node.js process ${process.pid}` },
        realtime: { state: 'online', detail: `${clients.length} connected client(s)` },
        https: metrics.https, firewall: metrics.firewall, uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      },
      system: metrics.system(),
      rooms: rooms.adminList(),
      totals: { activeRooms: rooms.size, participants: rooms.participantCount, sockets: clients.length, relayedEnvelopes: counters.relayedEnvelopes, roomsCreated: counters.roomsCreated, roomsClosed: counters.roomsClosed },
      security: {
        rateLimited: counters.rateLimited, invalidRequests: counters.invalidRequests, rejectedConnections: counters.rejectedConnections,
        failedAdminLogins: counters.failedAdminLogins, failedSignIns: counters.failedSignIns, connectionErrors: counters.connectionErrors, replaysRejected: counters.replaysRejected, failedJoins: counters.failedJoins,
      },
      network: {
        publicPort: config.port, adminBind: `${config.adminHost}:${config.adminPort}`, publicUrl: config.publicUrl, websocketClients: ws, pollingClients: clients.length - ws,
        interfaces: Object.entries(os.networkInterfaces()).flatMap(([name, a]) => (a ?? []).map((x) => ({ name, address: x.address, family: x.family }))),
      },
      settings: [
        { key: 'PORT', value: String(config.port), reloadable: false },
        { key: 'ADMIN_HOST : ADMIN_PORT', value: `${config.adminHost}:${config.adminPort}`, reloadable: false },
        { key: 'TRUST_PROXY', value: String(config.trustProxy), reloadable: false },
        { key: 'ALLOWED_ORIGINS', value: config.allowedOrigins.join(', ') || 'Same origin only', reloadable: false },
        { key: 'SIGN_IN', value: config.signInRequired ? 'required' : 'optional', reloadable: false },
        { key: 'Room capacity ceiling', value: String(config.maxCapacity), reloadable: false },
        { key: 'MAX_ROOMS', value: String(L.maxRooms), reloadable: true },
        { key: 'MAX_CONNECTIONS_PER_IP', value: String(L.maxConnectionsPerIp), reloadable: true },
        { key: 'CREATE_PER_MINUTE_PER_IP', value: String(L.createPerMinutePerIp), reloadable: true },
        { key: 'JOIN_PER_MINUTE_PER_IP', value: String(L.joinPerMinutePerIp), reloadable: true },
        { key: 'MESSAGES_PER_10_SEC', value: String(L.messagesPer10Sec), reloadable: true },
        { key: 'MAX_ENVELOPE_BYTES', value: String(L.maxEnvelopeBytes), reloadable: true },
      ],
    };
    res.json(snapshot);
  });

  router.get('/accounts', (_req, res) => { res.json(accounts.list()); });
  router.get('/logs', (_req, res) => { res.json(logger.recent()); });

  /** Every dangerous action needs the password again, on top of a valid session. */
  const Action = z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('end_room'), password: z.string().max(256), ref: z.string().max(32), createdAt: z.number() }),
    z.strictObject({ action: z.literal('account_invite'), password: z.string().max(256), name: z.string().trim().min(1).max(MAX_NAME_LENGTH).regex(/^[^\p{C}<>]+$/u), role: z.enum(ROLES) }),
    z.strictObject({ action: z.enum(['account_link', 'account_revoke']), password: z.string().max(256), id: z.uuid() }),
    z.strictObject({ action: z.enum(['restart', 'stop', 'reload']), password: z.string().max(256) }),
  ]);
  router.post('/action', async (req, res) => {
    const body = Action.safeParse(req.body);
    if (!body.success) { counters.invalidRequests++; res.status(400).json({ error: 'Invalid request.' }); return; }
    const a = body.data;
    if (!(await checkPassword(req, res, config.adminUsername, a.password))) return;
    logger.log('SECURITY', `admin_${a.action}`, a.action === 'end_room' ? { room: a.ref } : {});
    // The code sits after "#", so it does not reach web server logs when the link is opened.
    const link = (code: string) => res.json({ ok: true, enrollUrl: `${relyingParty(config).origins[0]}/enroll#${code}` });
    if (a.action === 'account_invite') {
      if (accounts.nameTaken(a.name)) res.status(409).json({ error: 'A team member with this name already exists.' });
      else link(accounts.invite(a.name, a.role));
    } else if (a.action === 'account_link') {
      const code = accounts.newLink(a.id);
      if (code) link(code); else res.status(404).json({ error: 'That account no longer exists.' });
    } else if (a.action === 'account_revoke') {
      if (accounts.revoke(a.id)) res.json({ ok: true }); else res.status(404).json({ error: 'That account no longer exists.' });
    } else if (a.action === 'end_room') {
      if (rooms.closeByRef(a.ref, a.createdAt)) res.json({ ok: true });
      else res.status(404).json({ error: 'That room is no longer active.' });
    } else if (a.action === 'reload') {
      try { reloadLimits(config); res.json({ ok: true }); }
      catch { res.status(400).json({ error: 'The .env file has an invalid value. Nothing was changed.' }); }
    } else {
      res.json({ ok: true });
      setTimeout(() => shutdown(a.action === 'restart' ? 75 : 0), 200);
    }
  });
  return router;
}
