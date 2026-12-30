import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { AdminSnapshot, MetricPoint, StatusItem } from '../shared/protocol.js';

const cpuTimes = () => os.cpus().reduce((a, c) => {
  const total = Object.values(c.times).reduce((x, y) => x + y, 0);
  return { idle: a.idle + c.times.idle, total: a.total + total };
}, { idle: 0, total: 0 });

/** Network counters are only available on Linux; elsewhere we report null, never a guess. */
function netBytes(): { rx: number; tx: number } | null {
  if (process.platform !== 'linux') return null;
  try {
    let rx = 0, tx = 0;
    for (const line of fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)) {
      const [iface, rest] = line.split(':');
      if (!rest || iface.trim() === 'lo') continue;
      const f = rest.trim().split(/\s+/).map(Number);
      rx += f[0]; tx += f[8];
    }
    return { rx, tx };
  } catch { return null; }
}

export class Metrics {
  private prevCpu = cpuTimes();
  private prevNet = netBytes();
  private prevAt = Date.now();
  private loop = monitorEventLoopDelay({ resolution: 20 });
  private timers: NodeJS.Timeout[] = [];
  private history: MetricPoint[] = [];
  private lagMs = 0;
  https: StatusItem = { state: 'not_configured', detail: 'PUBLIC_URL is not set' };
  firewall: StatusItem = { state: 'unknown', detail: 'Not checked yet' };

  constructor(private readonly publicUrl: string | null) {}

  start() {
    this.loop.enable();
    this.timers = [setInterval(() => this.sample(), 2000), setInterval(() => this.probe(), 30_000)];
    this.probe();
  }
  stop() { this.timers.forEach(clearInterval); this.loop.disable(); }

  private sample() {
    const now = Date.now(), cpu = cpuTimes(), net = netBytes(), dt = (now - this.prevAt) / 1000;
    const total = cpu.total - this.prevCpu.total;
    this.history.push({
      at: now,
      cpu: total > 0 ? Math.round((1 - (cpu.idle - this.prevCpu.idle) / total) * 1000) / 10 : null,
      ram: Math.round((1 - os.freemem() / os.totalmem()) * 1000) / 10,
      rx: net && this.prevNet ? Math.round((net.rx - this.prevNet.rx) / dt) : null,
      tx: net && this.prevNet ? Math.round((net.tx - this.prevNet.tx) / dt) : null,
    });
    if (this.history.length > 60) this.history.shift();
    this.lagMs = Math.max(0, Math.round((this.loop.mean / 1e6 - 20) * 10) / 10) || 0;
    this.loop.reset();
    this.prevCpu = cpu; this.prevNet = net; this.prevAt = now;
  }

  private probe() {
    if (this.publicUrl?.startsWith('https://')) {
      fetch(new URL('/api/health', this.publicUrl), { signal: AbortSignal.timeout(5000) })
        .then((r) => { this.https = r.ok ? { state: 'online', detail: 'Certificate valid; health check passed over HTTPS' } : { state: 'offline', detail: `Health check returned ${r.status}` }; })
        .catch(() => { this.https = { state: 'offline', detail: 'Public HTTPS address is not reachable from this server' }; });
    } else if (this.publicUrl) this.https = { state: 'offline', detail: 'PUBLIC_URL is not an https:// address' };

    if (process.platform !== 'linux') { this.firewall = { state: 'unknown', detail: 'Firewall check is only supported on Linux' }; return; }
    execFile('systemctl', ['is-active', 'ufw'], { timeout: 3000 }, (_e, out) => {
      if (String(out).trim() === 'active') { this.firewall = { state: 'online', detail: 'ufw service is active (rules are not inspected)' }; return; }
      let enabled = false;
      try { enabled = /^ENABLED=yes/m.test(fs.readFileSync('/etc/ufw/ufw.conf', 'utf8')); } catch { /* ufw is not installed */ }
      this.firewall = enabled
        ? { state: 'unknown', detail: 'ufw is enabled in its settings, but its service is not running. Check with: sudo ufw status' }
        : { state: 'offline', detail: 'ufw is not active' };
    });
  }

  system(): AdminSnapshot['system'] {
    const last = this.history.at(-1), mem = process.memoryUsage();
    let diskTotal: number | null = null, diskUsed: number | null = null;
    try { const s = fs.statfsSync(process.cwd()); diskTotal = s.blocks * s.bsize; diskUsed = (s.blocks - s.bfree) * s.bsize; } catch { /* reported as unavailable */ }
    return {
      platform: `${os.type()} ${os.release()}`, cpuModel: os.cpus()[0]?.model.trim() ?? 'Unknown', cores: os.cpus().length,
      cpuPercent: last?.cpu ?? null, ramTotal: os.totalmem(), ramUsed: os.totalmem() - os.freemem(), diskTotal, diskUsed,
      netRxPerSec: last?.rx ?? null, netTxPerSec: last?.tx ?? null,
      process: { pid: process.pid, node: process.version, rssBytes: mem.rss, heapUsedBytes: mem.heapUsed, eventLoopLagMs: this.lagMs },
      history: this.history,
    };
  }
}
