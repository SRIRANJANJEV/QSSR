import { randomUUID } from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse, type AuthenticationResponseJSON, type RegistrationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';
import type { MemberSession } from '../shared/protocol.js';
import type { Accounts } from './accounts.js';
import type { Config } from './config.js';
import { WindowLimiter, type Counters } from './limits.js';
import type { Logger } from './logger.js';
import { clientIp } from './realtime.js';

const FLOW_MS = 5 * 60_000;
type Flow = { challenge: string; until: number; accountId?: string; codeHash?: string };

export const relyingParty = (config: Config) => config.publicUrl
  ? { id: new URL(config.publicUrl).hostname, origins: [new URL(config.publicUrl).origin] }
  : { id: 'localhost', origins: [`http://localhost:${config.port}`, 'http://localhost:5173'] };

/** Passkey sign-in. The library checks challenge, origin, signature and user verification. */
export function authRouter(config: Config, accounts: Accounts, counters: Counters, logger: Logger) {
  const router = express.Router();
  const flows = new Map<string, Flow>();
  const limiter = new WindowLimiter(60_000);
  const open = (f: Omit<Flow, 'until'>) => {
    const now = Date.now();
    for (const [k, v] of flows) if (v.until <= now || flows.size > 1000) flows.delete(k);
    const flowId = randomUUID();
    flows.set(flowId, { ...f, until: now + FLOW_MS });
    return flowId;
  };
  /** A challenge can be answered once. */
  const take = (id: string) => { const f = flows.get(id); flows.delete(id); return f && f.until > Date.now() ? f : undefined; };
  const refuse = (req: Request, res: Response, status: number, error: string) => {
    counters.failedSignIns++;
    logger.log('SECURITY', 'member_sign_in_refused', { ip: clientIp(req, config.trustProxy), code: String(status) });
    res.status(status).json({ error });
  };
  const signIn = (res: Response, accountId: string) => {
    const s = accounts.startSession(accountId);
    res.cookie(s.cookie, s.token, { httpOnly: true, sameSite: 'strict', secure: config.publicUrl?.startsWith('https://') ?? false, maxAge: s.maxAge, path: '/' });
    logger.log('INFO', 'member_signed_in', { account: accountId.slice(0, 8) });
  };

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
      if (req.headers['x-qssr'] !== '1') { res.status(403).json({ error: 'Missing request header.' }); return; }
      if (!limiter.take(clientIp(req, config.trustProxy), config.limits.signInPerMinutePerIp)) { counters.rateLimited++; res.status(429).json({ error: 'Too many attempts. Wait a minute and try again.' }); return; }
    }
    next();
  });
  router.use(express.json({ limit: '16kb' }));

  router.get('/session', (req, res) => {
    const a = accounts.fromCookie(req.headers.cookie);
    res.json({ account: a ? { name: a.name, role: a.role } : null, required: config.signInRequired } satisfies MemberSession);
  });
  router.post('/logout', (req, res) => { res.clearCookie(accounts.endSession(req.headers.cookie), { path: '/' }).json({ ok: true }); });

  router.post('/enroll/options', async (req, res) => {
    const body = z.strictObject({ code: z.string().max(64) }).safeParse(req.body);
    const a = body.success ? accounts.byCode(body.data.code) : undefined;
    if (!a) { refuse(req, res, 404, 'This invitation is not valid. It may have expired or already been used. Ask your administrator for a new one.'); return; }
    const options = await generateRegistrationOptions({
      rpName: 'Quantum Shield Secure Room', rpID: relyingParty(config).id, userName: a.name, userID: new TextEncoder().encode(a.id),
      attestationType: 'none', authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    res.json({ flowId: open({ challenge: options.challenge, accountId: a.id, codeHash: a.enrollment!.codeHash }), options, name: a.name, role: a.role });
  });
  router.post('/enroll/verify', async (req, res) => {
    const body = z.strictObject({ flowId: z.uuid(), response: z.looseObject({}) }).safeParse(req.body);
    const flow = body.success ? take(body.data.flowId) : undefined;
    if (!flow?.accountId || !flow.codeHash) { refuse(req, res, 400, 'This request has expired. Open the invitation link again.'); return; }
    const rp = relyingParty(config);
    const v = await verifyRegistrationResponse({ response: body.data!.response as unknown as RegistrationResponseJSON, expectedChallenge: flow.challenge, expectedOrigin: rp.origins, expectedRPID: rp.id, requireUserVerification: true }).catch(() => null);
    if (!v?.verified || !v.registrationInfo) { refuse(req, res, 400, 'The passkey could not be verified.'); return; }
    const c = v.registrationInfo.credential;
    if (!accounts.enroll(flow.accountId, flow.codeHash, { id: c.id, publicKey: Buffer.from(c.publicKey).toString('base64url'), counter: c.counter, transports: c.transports })) { refuse(req, res, 409, 'This invitation was already used.'); return; }
    signIn(res, flow.accountId);
    res.json({ ok: true });
  });

  router.post('/login/options', async (_req, res) => {
    const options = await generateAuthenticationOptions({ rpID: relyingParty(config).id, userVerification: 'required' });
    res.json({ flowId: open({ challenge: options.challenge }), options });
  });
  router.post('/login/verify', async (req, res) => {
    const body = z.strictObject({ flowId: z.uuid(), response: z.looseObject({ id: z.string().max(1024) }) }).safeParse(req.body);
    const flow = body.success ? take(body.data.flowId) : undefined;
    const a = body.success ? accounts.byCredential(body.data.response.id) : undefined;
    if (!flow || flow.accountId || !a?.credential) { refuse(req, res, 401, 'This passkey does not belong to an active team account.'); return; }
    const rp = relyingParty(config), c = a.credential;
    const v = await verifyAuthenticationResponse({
      response: body.data!.response as unknown as AuthenticationResponseJSON, expectedChallenge: flow.challenge, expectedOrigin: rp.origins, expectedRPID: rp.id, requireUserVerification: true,
      credential: { id: c.id, publicKey: new Uint8Array(Buffer.from(c.publicKey, 'base64url')), counter: c.counter },
    }).catch(() => null);
    if (!v?.verified) { refuse(req, res, 401, 'The passkey could not be verified.'); return; }
    accounts.updateCounter(a.id, v.authenticationInfo.newCounter);
    signIn(res, a.id);
    res.json({ ok: true });
  });
  return router;
}
