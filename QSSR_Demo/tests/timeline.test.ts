import assert from 'node:assert/strict';
import test from 'node:test';
import { append, exportTimeline, makeHeader, shortFingerprint, startHash, verifyTimeline, type TimelineEntry } from '../src/services/timeline.js';

const header = makeHeader('QS-7K2M-9XQ4-B3TD-W8RN', 'INC-1042 Ransomware triage', 'Critical', 1000, false);
const chain = ['Isolated FS-02', 'Reset three accounts', 'Informed legal'].reduce<TimelineEntry[]>((all, text, i) =>
  [...all, append(header, all, { proposalId: `p${i}`, at: 2000 + i, kind: 'Action', author: 'Ann', role: 'SOC analyst', text })], []);
const file = () => JSON.parse(exportTimeline(header, chain));
const check = (change: (d: ReturnType<typeof file>) => void) => { const d = file(); change(d); return verifyTimeline(JSON.stringify(d)); };

test('an untouched export verifies and does not contain the room ID', () => {
  const v = verifyTimeline(exportTimeline(header, chain));
  assert.ok(v.ok && v.entries.length === 3 && v.fingerprint === chain[2].hash);
  assert.ok(!exportTimeline(header, chain).includes('7K2M'));
  assert.match(shortFingerprint(chain[2].hash), /^([0-9A-F]{4} ){4}[0-9A-F]{4}$/);
});
test('any edit, removal, insertion or re-ordering is detected', () => {
  for (const [name, change] of Object.entries<Parameters<typeof check>[0]>({
    text: (d) => { d.entries[1].text += '.'; }, author: (d) => { d.entries[1].author = 'Bob'; }, role: (d) => { d.entries[1].role = 'Legal'; }, time: (d) => { d.entries[1].at++; }, kind: (d) => { d.entries[1].kind = 'Decision'; },
    removed: (d) => { d.entries.splice(1, 1); }, 'removed first': (d) => { d.entries.shift(); }, 'removed last': (d) => { d.entries.pop(); }, swapped: (d) => { d.entries.reverse(); },
    inserted: (d) => { d.entries.splice(1, 0, d.entries[0]); }, title: (d) => { d.header.title = 'Drill'; }, simulated: (d) => { d.header.simulated = true; }, fingerprint: (d) => { d.fingerprint = startHash(header); },
  })) assert.equal(check(change).ok, false, name);
  const v = check((d) => { d.entries[1].text = 'x'; });
  assert.ok(!v.ok && v.brokenAt === 1);
});
test('a fully rebuilt chain is consistent but has another fingerprint', () => {
  const forged = [append(header, [], { ...chain[0], text: 'Nothing happened' })];
  const v = verifyTimeline(exportTimeline(header, forged));
  assert.ok(v.ok && v.fingerprint !== chain[0].hash);
});
test('unrelated or malformed files are refused without crashing', () => {
  for (const s of ['', 'null', '[]', '{}', '{"format":"qssr-timeline/v1"}', '{"format":"qssr-timeline/v1","header":null,"entries":[null]}']) assert.equal(verifyTimeline(s).ok, false, s);
});
