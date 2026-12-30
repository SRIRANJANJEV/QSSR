import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { ServerLimits } from '../shared/protocol.js';
import { Accounts } from './accounts.js';
import { adminRouter } from './admin.js';
import { authRouter } from './auth.js';
import type { Config } from './config.js';
import { Counters } from './limits.js';
import { Logger } from './logger.js';
import { Metrics } from './metrics.js';
import { attachRealtime } from './realtime.js';
import { RoomManager } from './rooms.js';

const headers = () => helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'", "'unsafe-inline'"], fontSrc: ["'self'"], imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'ws:', 'wss:'], objectSrc: ["'none'"], baseUri: ["'none'"], frameAncestors: ["'none'"], formAction: ["'self'"],
    },
  },
  strictTransportSecurity: false, // set by Nginx, where TLS actually terminates
  referrerPolicy: { policy: 'no-referrer' },
});

export function createQssr(config: Config, opts: { echoLogs?: boolean; staticDir?: string; onExit?: (code: number) => void } = {}) {
  const rooms = new RoomManager(), counters = new Counters(), metrics = new Metrics(config.publicUrl);
  const logger = new Logger(opts.echoLogs ?? true);
  const accounts = new Accounts(config.accountsFile);
  const staticDir = opts.staticDir ?? path.resolve('dist');
  const page = (file: string) => (_req: Request, res: Response) => {
    const f = path.join(staticDir, file);
    if (fs.existsSync(f)) res.sendFile(f); else res.status(503).type('text').send('Client not built. Run: npm run build');
  };
  const onError = (_e: unknown, _req: Request, res: Response, _next: NextFunction) => { counters.invalidRequests++; res.status(400).json({ error: 'Invalid request.' }); };

  const pub = express().disable('x-powered-by').use(headers());
  pub.get('/api/health', (_req, res) => {
    const limits: ServerLimits = { lifetimesSec: config.lifetimesSec, maxCapacity: config.maxCapacity };
    res.setHeader('Cache-Control', 'no-store');
    res.json({ service: 'qssr', status: 'ok', limits });
  });
  pub.use('/api/auth', authRouter(config, accounts, counters, logger));
  pub.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found' }); });
  pub.get('/admin.html', (_req, res) => { res.status(404).type('text').send('Not found'); }); // control center is never on the public port
  pub.use(express.static(staticDir, { index: false }), page('index.html'), onError);
  const pubServer = http.createServer(pub);
  const io = attachRealtime(pubServer, config, rooms, counters, logger, accounts);

  const stop = async () => {
    rooms.closeAll('server_shutdown');
    metrics.stop();
    await new Promise((r) => setTimeout(r, 100)); // let the closing notice reach clients
    await io.close();
    admServer.closeAllConnections();
    await new Promise((r) => admServer.close(r));
  };

  const adm = express().disable('x-powered-by').use(headers());
  adm.use((req, res, next) => { // blocks DNS-rebinding pages from reaching the loopback listener
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (config.adminAllowedHosts.includes(host)) next(); else { counters.rejectedConnections++; res.status(403).type('text').send('Host not allowed'); }
  });
  adm.use('/api/admin', adminRouter({ config, rooms, counters, logger, metrics, io, accounts, shutdown: (code) => { void stop().then(() => opts.onExit?.(code)); } }));
  adm.use(express.static(staticDir, { index: false }), page('admin.html'), onError);
  const admServer = http.createServer(adm);

  const listen = (s: http.Server, port: number, host: string) => new Promise<number>((ok, fail) => {
    s.once('error', fail).listen(port, host, () => ok((s.address() as AddressInfo).port));
  });
  return {
    rooms, accounts, counters, logger, stop,
    async start() {
      config.port = await listen(pubServer, config.port, config.host);
      config.adminPort = await listen(admServer, config.adminPort, config.adminHost);
      metrics.start();
      logger.log('INFO', 'server_started');
      return { port: config.port, adminPort: config.adminPort };
    },
  };
}
