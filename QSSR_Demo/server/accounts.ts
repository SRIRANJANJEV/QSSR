import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AccountInfo, Role } from '../shared/protocol.js';
import { sha256 } from './rooms.js';

export interface Credential { id: string; publicKey: string; counter: number; transports?: string[] }
interface Account { id: string; name: string; role: Role; createdAt: number; credential?: Credential; enrollment?: { codeHash: string; expiresAt: number } }

const ENROLL_MS = 24 * 3_600_000;
const SESSION_MS = 8 * 3_600_000;
const COOKIE = 'qssr_session';

/**
 * Team accounts. This is the only thing QSSR writes to disk: name, role and the PUBLIC half of each
 * passkey. There are no passwords, and nothing about rooms or messages is ever stored here.
 */
export class Accounts {
  private accounts = new Map<string, Account>();
  private sessions = new Map<string, { accountId: string; until: number }>(); // sha256(token)
  onRevoked: (accountId: string) => void = () => {};

  constructor(private readonly file: string) {
    if (fs.existsSync(file)) for (const a of JSON.parse(fs.readFileSync(file, 'utf8')) as Account[]) this.accounts.set(a.id, a);
  }
  private save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify([...this.accounts.values()], null, 2), { mode: 0o600 });
    fs.renameSync(`${this.file}.tmp`, this.file); // a crash can never leave a half-written file
  }

  list(): AccountInfo[] {
    const now = Date.now();
    return [...this.accounts.values()].map((a) => ({ id: a.id, name: a.name, role: a.role, createdAt: a.createdAt,
      status: a.credential ? 'active' : a.enrollment && a.enrollment.expiresAt > now ? 'invited' : 'link_expired' }));
  }
  nameTaken(name: string) { return [...this.accounts.values()].some((a) => a.name.toLowerCase() === name.toLowerCase()); }
  get(id: string) { return this.accounts.get(id); }
  byCredential(credentialId: string) { return [...this.accounts.values()].find((a) => a.credential?.id === credentialId); }

  /** Returns a one-time code. Only its hash is stored. */
  invite(name: string, role: Role): string {
    const a: Account = { id: randomUUID(), name, role, createdAt: Date.now() };
    this.accounts.set(a.id, a);
    return this.newLink(a.id)!;
  }
  /** Replaces a lost device: the old passkey and its sessions stop working at once. */
  newLink(id: string): string | null {
    const a = this.accounts.get(id);
    if (!a) return null;
    const code = randomBytes(20).toString('base64url');
    const had = Boolean(a.credential);
    delete a.credential;
    a.enrollment = { codeHash: sha256(code), expiresAt: Date.now() + ENROLL_MS };
    this.save();
    if (had) this.endSessions(id);
    return code;
  }
  revoke(id: string): boolean {
    if (!this.accounts.delete(id)) return false;
    this.save();
    this.endSessions(id);
    return true;
  }
  private endSessions(id: string) {
    for (const [k, s] of this.sessions) if (s.accountId === id) this.sessions.delete(k);
    this.onRevoked(id);
  }

  byCode(code: string) {
    const h = sha256(code), now = Date.now();
    return [...this.accounts.values()].find((a) => a.enrollment?.codeHash === h && a.enrollment.expiresAt > now);
  }
  /** Uses up the code. False when it was already used in the meantime. */
  enroll(id: string, codeHash: string, credential: Credential): boolean {
    const a = this.accounts.get(id);
    if (!a || a.enrollment?.codeHash !== codeHash) return false;
    delete a.enrollment;
    a.credential = credential;
    this.save();
    return true;
  }
  updateCounter(id: string, counter: number) {
    const a = this.accounts.get(id);
    if (a?.credential && a.credential.counter !== counter) { a.credential.counter = counter; this.save(); }
  }

  startSession(accountId: string): { cookie: string; token: string; maxAge: number } {
    const now = Date.now();
    for (const [k, s] of this.sessions) if (s.until <= now) this.sessions.delete(k);
    const token = randomBytes(32).toString('base64url');
    this.sessions.set(sha256(token), { accountId, until: now + SESSION_MS });
    return { cookie: COOKIE, token, maxAge: SESSION_MS };
  }
  private tokenFrom(cookieHeader: string | undefined) { return /(?:^|;\s*)qssr_session=([\w-]+)/.exec(cookieHeader ?? '')?.[1]; }
  fromCookie(cookieHeader: string | undefined): Account | undefined {
    const token = this.tokenFrom(cookieHeader), s = token && this.sessions.get(sha256(token));
    return s && s.until > Date.now() ? this.accounts.get(s.accountId) : undefined;
  }
  endSession(cookieHeader: string | undefined) { const t = this.tokenFrom(cookieHeader); if (t) this.sessions.delete(sha256(t)); return COOKIE; }
}
