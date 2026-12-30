import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { createQssr } from '../server/app.js';
import { loadConfig, type Config } from '../server/config.js';
import type { CreateOptions, JoinOptions } from '../src/services/room-service.js';
import { KEY_TIMING, LiveRoomService } from '../src/services/live-room-service.js';

process.env.QSSR_ENV_FILE = 'tests/none.env';

export const tempAccounts = () => path.join(os.tmpdir(), `qssr-test-${randomUUID()}`, 'accounts.json');

export async function startServer(over: Partial<Omit<Config, 'limits'>> & { limits?: Partial<Config['limits']> } = {}, onExit?: (c: number) => void) {
  const base = loadConfig();
  const config: Config = { ...base, port: 0, adminPort: 0, accountsFile: tempAccounts(), host: '127.0.0.1', lifetimesSec: [1, 2, 300], resumeGraceMs: 600, ...over, limits: { ...base.limits, joinPerMinutePerIp: 500, createPerMinutePerIp: 100, ...over.limits } };
  const app = createQssr(config, { echoLogs: false, onExit });
  const { port, adminPort } = await app.start();
  return { app, config, url: `http://127.0.0.1:${port}`, adminUrl: `http://127.0.0.1:${adminPort}` };
}
/** The real client, with defaults for the details most tests do not care about. */
class TestClient extends LiveRoomService {
  override create(o: Partial<CreateOptions> & { name: string; lifetimeSec: number; maxParticipants: number }) { return super.create({ role: 'Incident lead', title: '', severity: '', ...o }); }
  override join(o: Partial<JoinOptions> & { name: string; roomId: string }) { return super.join({ role: 'SOC analyst', ...o }); }
}
export const client = (url: string, cookie?: string, timing = { ...KEY_TIMING, graceMs: 500 }) => new TestClient(url, timing, cookie ? { extraHeaders: { cookie } } : {});
/** Makes a room creator accept everyone, for tests that are about something else. */
export function acceptAll(host: LiveRoomService) {
  const seen = new Set<string>();
  host.subscribe(() => { for (const r of host.getState().requests) if (!seen.has(r.id)) { seen.add(r.id); void host.decide(r.id, true).catch(() => {}); } });
  return host;
}
export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function until(check: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!check()) { if (Date.now() > end) throw new Error('Timed out waiting for condition'); await wait(15); }
}
export const texts = (s: LiveRoomService) => s.getState().messages.filter((m) => m.kind === 'message').map((m) => m.text);
/** Reaches the raw socket so a test can behave like a hostile client. */
export const raw = (s: LiveRoomService) => (s as unknown as { socket: import('socket.io-client').Socket }).socket;
