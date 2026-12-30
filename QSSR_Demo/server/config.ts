import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { MAX_ROOM_CAPACITY } from '../shared/protocol.js';

export interface Limits {
  maxRooms: number;
  maxConnectionsPerIp: number;
  createPerMinutePerIp: number;
  joinPerMinutePerIp: number;
  messagesPer10Sec: number;
  maxEnvelopeBytes: number;
  signInPerMinutePerIp: number;
}

export interface Config {
  port: number;
  host: string;
  adminPort: number;
  adminHost: string;
  adminUsername: string;
  adminPasswordHash: string;
  adminAllowedHosts: string[];
  allowedOrigins: string[];
  trustProxy: boolean;
  publicUrl: string | null;
  lifetimesSec: number[];
  maxCapacity: number;
  resumeGraceMs: number;
  signInRequired: boolean;
  accountsFile: string;
  limits: Limits;
}

export const ENV_FILE = process.env.QSSR_ENV_FILE ?? '.env';

function readEnv(): Record<string, string | undefined> {
  const file = fs.existsSync(ENV_FILE) ? parseEnv(fs.readFileSync(ENV_FILE, 'utf8')) : {};
  return { ...file, ...process.env };
}

const int = (v: string | undefined, fallback: number, min: number, max: number) => {
  if (v === undefined || v.trim() === '') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Configuration value "${v}" must be a whole number from ${min} to ${max}`);
  return n;
};
/** A typing mistake must stop the server, not silently turn a protection off. */
const oneOf = (v: string | undefined, allowed: string[]) => {
  const x = v?.trim() || allowed[0];
  if (!allowed.includes(x)) throw new Error(`Configuration value "${x}" must be one of: ${allowed.join(', ')}`);
  return x;
};
const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

function limitsFrom(env: Record<string, string | undefined>): Limits {
  return {
    maxRooms: int(env.MAX_ROOMS, 25, 1, 1000),
    maxConnectionsPerIp: int(env.MAX_CONNECTIONS_PER_IP, 60, 1, 10_000),
    createPerMinutePerIp: int(env.CREATE_PER_MINUTE_PER_IP, 10, 1, 1000),
    joinPerMinutePerIp: int(env.JOIN_PER_MINUTE_PER_IP, 40, 1, 1000),
    messagesPer10Sec: int(env.MESSAGES_PER_10_SEC, 20, 1, 1000),
    maxEnvelopeBytes: int(env.MAX_ENVELOPE_BYTES, 32_768, 1024, 60_000),
    signInPerMinutePerIp: int(env.SIGN_IN_PER_MINUTE_PER_IP, 40, 1, 1000),
  };
}

export function loadConfig(): Config {
  const env = readEnv();
  return {
    port: int(env.PORT, 3001, 0, 65535),
    host: env.HOST || '0.0.0.0',
    adminPort: int(env.ADMIN_PORT, 3002, 0, 65535),
    adminHost: env.ADMIN_HOST || '127.0.0.1',
    adminUsername: env.ADMIN_USERNAME ?? '',
    adminPasswordHash: env.ADMIN_PASSWORD_HASH ?? '',
    adminAllowedHosts: ['localhost', '127.0.0.1', '[::1]', ...list(env.ADMIN_ALLOWED_HOSTS)],
    allowedOrigins: list(env.ALLOWED_ORIGINS),
    trustProxy: env.TRUST_PROXY === 'true',
    publicUrl: env.PUBLIC_URL || null,
    lifetimesSec: [60, 300, 600, 900, 1800, 3600],
    maxCapacity: MAX_ROOM_CAPACITY,
    resumeGraceMs: 20_000,
    signInRequired: oneOf(env.SIGN_IN, ['optional', 'required']) === 'required',
    accountsFile: path.resolve(env.DATA_DIR || 'data', 'accounts.json'),
    limits: limitsFrom(env),
  };
}

/** Only non-secret operational limits can change while running. Ports and credentials need a restart. */
export function reloadLimits(config: Config): void {
  Object.assign(config.limits, limitsFrom(readEnv()));
}
