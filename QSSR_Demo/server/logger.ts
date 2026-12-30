import type { LogEntry, LogLevel } from '../shared/protocol.js';

/**
 * Operational log. Only these fields can ever be logged; message bodies, envelopes, keys, tokens,
 * display names and full room IDs have no field to go in.
 */
export interface LogFields { room?: string; ip?: string; code?: string; count?: number; reason?: string; account?: string }

export class Logger {
  private entries: LogEntry[] = [];
  private nextId = 1;
  constructor(private readonly echo: boolean, private readonly capacity = 500) {}

  log(level: LogLevel, event: string, fields: LogFields = {}) {
    const parts: string[] = [];
    if (fields.room) parts.push(`room=${fields.room}`);
    if (fields.ip) parts.push(`ip=${maskIp(fields.ip)}`);
    if (fields.account) parts.push(`account=${fields.account}`);
    if (fields.code) parts.push(`code=${fields.code}`);
    if (fields.reason) parts.push(`reason=${fields.reason}`);
    if (fields.count !== undefined) parts.push(`count=${fields.count}`);
    const entry = { id: this.nextId++, at: Date.now(), level, event, detail: parts.join(' ') };
    this.entries.push(entry);
    if (this.entries.length > this.capacity) this.entries.shift();
    if (this.echo) console.log(`${new Date(entry.at).toISOString()} ${level} ${event} ${entry.detail}`);
  }
  recent(): LogEntry[] { return [...this.entries].reverse(); }
}

export function maskIp(ip: string): string {
  const v4 = ip.replace(/^::ffff:/, '');
  if (/^\d+\.\d+\.\d+\.\d+$/.test(v4)) return v4.replace(/\.\d+$/, '.x');
  return v4 === '::1' ? '::1' : v4.split(':').slice(0, 3).join(':') + '::x';
}
