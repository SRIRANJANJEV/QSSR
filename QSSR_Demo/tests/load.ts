/**
 * Load test with the real client and real encryption.
 *
 *   npm run load                                          starts its own server on this computer
 *   npm run load -- --url https://rooms.example.org       tests a running server
 *   options: --people 20  --rooms 1  --seconds 40  --every 4   (each person sends one message every 4 s)
 *
 * All simulated people run in this one process, so for more than one or two rooms this computer, not the
 * server, may become the limit. The server must allow guests, and its limits per IP address still apply.
 */
import { parseArgs } from 'node:util';
import { LiveRoomService } from '../src/services/live-room-service.js';
import { acceptAll, client, startServer, wait } from './helpers.js';

const { values: v } = parseArgs({ options: { url: { type: 'string' }, people: { type: 'string', default: '20' }, rooms: { type: 'string', default: '1' }, seconds: { type: 'string', default: '40' }, every: { type: 'string', default: '4' } } });
const people = Number(v.people), rooms = Number(v.rooms), seconds = Number(v.seconds), every = Number(v.every);
if (![people, rooms, seconds, every].every((n) => n > 0) || people < 2 || people > 20) throw new Error('Use 2 to 20 people and positive numbers.');
const own = v.url ? null : await startServer();
const url = v.url ?? own!.url;
console.log(`${rooms} room(s) with ${people} people at ${url}, one message per person every ${every} s, for ${seconds} s`);

const sentAt = new Map<string, number>(), got = new Map<string, number>(), delays: number[] = [];
let errors = 0;
const group: LiveRoomService[][] = [];
const t0 = Date.now();
for (let r = 0; r < rooms; r++) {
  const host = acceptAll(client(url));
  await host.create({ name: `Host ${r}`, lifetimeSec: 300, maxParticipants: people });
  const guests = Array.from({ length: people - 1 }, () => client(url));
  await Promise.all(guests.map((g, i) => g.join({ name: `Load ${i}`, roomId: host.getState().room!.id })));
  group.push([host, ...guests]);
}
const joinMs = Date.now() - t0;
for (const g of group) for (const c of g) {
  let seen = 0;
  c.subscribe(() => {
    const { messages, selfId } = c.getState();
    for (const m of messages.slice(Math.min(seen, messages.length))) {
      if (m.kind === 'message' && m.from !== selfId && sentAt.has(m.text)) { delays.push(performance.now() - sentAt.get(m.text)!); got.set(m.text, (got.get(m.text) ?? 0) + 1); }
      if (m.kind === 'system' && /failed|Not delivered/.test(m.text)) errors++;
    }
    seen = messages.length;
  });
}
await wait(1500); // let the key exchange settle
const end = Date.now() + seconds * 1000;
await Promise.all(group.flatMap((g, r) => g.map(async (c, i) => {
  await wait((i / people) * every * 1000);
  for (let n = 0; Date.now() < end; n++) {
    const text = `${r}-${i}-${n} ${'x'.repeat(200)}`;
    sentAt.set(text, performance.now());
    await c.send(text).catch(() => { errors++; sentAt.delete(text); });
    await wait(every * 1000);
  }
})));
await wait(1500);

delays.sort((a, b) => a - b);
const at = (q: number) => Math.round(delays[Math.min(delays.length - 1, Math.floor(delays.length * q))] ?? NaN);
const expected = sentAt.size * (people - 1), received = [...got.values()].reduce((a, b) => a + b, 0);
const dropped = group.flat().filter((c) => c.getState().phase !== 'active' || c.getState().connection !== 'connected').length;
console.log(`everyone in after      ${joinMs} ms`);
console.log(`messages sent          ${sentAt.size}`);
console.log(`deliveries             ${received} of ${expected}`);
console.log(`delay, median / 95% / worst   ${at(0.5)} / ${at(0.95)} / ${at(1)} ms`);
console.log(`key changes per person ${Math.min(...group.flat().map((c) => c.getState().keyChanges))} or more`);
console.log(`errors                 ${errors}`);
console.log(`lost connections       ${dropped}`);
if (own) console.log(`server and clients together used ${Math.round(process.memoryUsage().rss / 1024 ** 2)} MB`);
group.flat().forEach((c) => c.leave());
await wait(200);
await own?.app.stop();
const ok = received === expected && !errors && !dropped;
console.log(ok ? 'PASSED: nothing was lost' : 'FAILED');
process.exit(ok ? 0 : 1);
