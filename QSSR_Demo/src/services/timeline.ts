/**
 * Tamper-evident incident timeline.
 *
 * Every entry contains the hash of the one before it, so changing, removing or re-ordering an entry
 * breaks every later hash. This makes changes DETECTABLE, not impossible: someone who edits a file can
 * recalculate all hashes. That is why people compare or write down the fingerprint (the last hash).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export const ENTRY_KINDS = ['Decision', 'Action', 'Finding'] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];
export const SEVERITIES = ['Low', 'Medium', 'High', 'Critical'] as const;
export const MAX_TITLE = 80;
export const MAX_ENTRY_CHARS = 500;
export const MAX_ENTRIES = 200;

export interface TimelineHeader { room: string; title: string; severity: string; createdAt: number; simulated: boolean }
export interface EntryContent { proposalId: string; at: number; kind: EntryKind; author: string; role: string; text: string }
export interface TimelineEntry extends EntryContent { index: number; prev: string; hash: string }

const FORMAT = 'qssr-timeline/v1';
const digest = (parts: (string | number | boolean)[]) => bytesToHex(sha256(utf8ToBytes(JSON.stringify([FORMAT, ...parts]))));

export const makeHeader = (roomId: string, title: string, severity: string, createdAt: number, simulated: boolean): TimelineHeader =>
  ({ room: bytesToHex(sha256(utf8ToBytes(roomId))), title, severity, createdAt, simulated });
export const startHash = (h: TimelineHeader) => digest(['start', h.room, h.title, h.severity, h.createdAt, h.simulated]);
const entryHash = (e: Omit<TimelineEntry, 'hash'>) => digest(['entry', e.index, e.prev, e.proposalId, e.at, e.kind, e.author, e.role, e.text]);

export function fingerprintOf(h: TimelineHeader, entries: TimelineEntry[]): string { return entries.at(-1)?.hash ?? startHash(h); }
/** 80 bits: short enough to read over the phone. */
export const shortFingerprint = (full: string) => full.slice(0, 20).toUpperCase().match(/.{4}/g)!.join(' ');

export function append(h: TimelineHeader, entries: TimelineEntry[], c: EntryContent): TimelineEntry {
  const e = { index: entries.length, prev: fingerprintOf(h, entries), proposalId: c.proposalId, at: c.at, kind: c.kind, author: c.author, role: c.role, text: c.text };
  return { ...e, hash: entryHash(e) };
}
export const follows = (h: TimelineHeader, before: TimelineEntry[], e: TimelineEntry) =>
  e.index === before.length && e.prev === fingerprintOf(h, before) && e.hash === entryHash(e);

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
export const isKind = (v: unknown): v is EntryKind => ENTRY_KINDS.includes(v as EntryKind);
export const isEntryText = (v: unknown): v is string => str(v, MAX_ENTRY_CHARS) && v.trim() !== '';
export function isHeader(v: unknown): v is TimelineHeader {
  const h = v as TimelineHeader;
  return !!h && typeof h === 'object' && str(h.room, 64) && str(h.title, MAX_TITLE) && str(h.severity, 20) && Number.isFinite(h.createdAt) && typeof h.simulated === 'boolean';
}
export function isEntry(v: unknown): v is TimelineEntry {
  const e = v as TimelineEntry;
  return !!e && typeof e === 'object' && Number.isInteger(e.index) && str(e.prev, 64) && str(e.hash, 64) && str(e.proposalId, 64) && Number.isFinite(e.at)
    && isKind(e.kind) && str(e.author, 64) && str(e.role, 40) && isEntryText(e.text);
}

export function exportTimeline(h: TimelineHeader, entries: TimelineEntry[]): string {
  return JSON.stringify({ format: FORMAT, header: h, entries, fingerprint: fingerprintOf(h, entries) }, null, 2);
}
export type Verification =
  | { ok: true; header: TimelineHeader; entries: TimelineEntry[]; fingerprint: string }
  | { ok: false; problem: string; header?: TimelineHeader; entries?: TimelineEntry[]; brokenAt?: number };

export function verifyTimeline(json: string): Verification {
  let d: { format?: unknown; header?: unknown; entries?: unknown; fingerprint?: unknown } | null;
  try { d = JSON.parse(json); } catch { return { ok: false, problem: 'This file is not readable as a timeline.' }; }
  if (d?.format !== FORMAT || !isHeader(d.header) || !Array.isArray(d.entries) || d.entries.length > MAX_ENTRIES || !d.entries.every(isEntry)) return { ok: false, problem: 'This file is not a QSSR timeline.' };
  const { header } = d, entries = d.entries as TimelineEntry[];
  for (let i = 0; i < entries.length; i++) if (!follows(header, entries.slice(0, i), entries[i])) return { ok: false, problem: `The chain breaks at entry ${i + 1}. That entry, or something before it, was changed after it was recorded.`, header, entries, brokenAt: i };
  const fingerprint = fingerprintOf(header, entries);
  if (d.fingerprint !== fingerprint) return { ok: false, problem: 'The stored fingerprint does not match the entries. Entries may have been removed from the end, or the incident details changed.', header, entries };
  return { ok: true, header, entries, fingerprint };
}
