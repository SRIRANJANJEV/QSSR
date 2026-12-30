import type { AccountInfo, Role, AdminRoom, AdminSnapshot, LogEntry, LogLevel, MetricPoint } from '../../shared/protocol.js';

export type AdminAction = { action: 'end_room'; ref: string; createdAt: number } | { action: 'account_invite'; name: string; role: Role } | { action: 'account_link' | 'account_revoke'; id: string; name: string } | { action: 'restart' | 'stop' | 'reload' };
export class AdminError extends Error { constructor(readonly status: number, message: string) { super(message); } }

export interface AdminService {
  readonly simulated: boolean;
  login(username: string, password: string): Promise<void>;
  logout(): Promise<void>;
  snapshot(): Promise<AdminSnapshot>;
  logs(): Promise<LogEntry[]>;
  accounts(): Promise<AccountInfo[]>;
  act(a: AdminAction, password: string): Promise<{ enrollUrl?: string }>;
}

export class LiveAdminService implements AdminService {
  readonly simulated = false;
  login(username: string, password: string) { return this.call<void>('login', { username, password }); }
  logout() { return this.call<void>('logout', {}); }
  snapshot() { return this.call<AdminSnapshot>('snapshot'); }
  logs() { return this.call<LogEntry[]>('logs'); }
  accounts() { return this.call<AccountInfo[]>('accounts'); }
  act(a: AdminAction, password: string) {
    const { name, ...rest } = a as { name?: string } & AdminAction; // shown in the dialog; the server only wants it for invitations
    return this.call<{ enrollUrl?: string }>('action', { ...rest, ...(a.action === 'account_invite' && { name }), password });
  }

  private async call<T>(path: string, body?: object): Promise<T> {
    let r: Response;
    try {
      r = await fetch(`/api/admin/${path}`, body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-QSSR-Admin': '1' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) }
        : { signal: AbortSignal.timeout(8000) });
    } catch { throw new AdminError(0, 'The backend is not responding.'); }
    const json = await r.json().catch(() => null);
    if (!r.ok || !json) throw new AdminError(json ? r.status : 0, json?.error ?? 'The backend is not responding.');
    return json as T;
  }
}

/** SIMULATED numbers, generated in the browser and modelled on the planned 4 GB server. */
export class DemoAdminService implements AdminService {
  readonly simulated = true;
  private startedAt = Date.now() - 93_600_000;
  private nextLog = 1;
  private entries: LogEntry[] = [];
  private history: MetricPoint[] = [];
  private limits = 20;
  private sec = { rateLimited: 3, invalidRequests: 5, rejectedConnections: 2, failedAdminLogins: 1, failedSignIns: 2, connectionErrors: 4, replaysRejected: 1, failedJoins: 6 };
  private relayed = 412;
  private closed = 7;
  private rooms: AdminRoom[];

  constructor() {
    const now = Date.now();
    const room = (ref: string, participants: number, maxParticipants: number, life: number, left: number): AdminRoom =>
      ({ ref, status: 'active', participants, maxParticipants, createdAt: now - (life - left) * 1000, expiresAt: now + left * 1000 });
    this.rooms = [room('QS-7K2M-****', 18, 20, 1800, 1480), room('QS-B3TD-****', 6, 10, 900, 512), room('QS-W8RN-****', 4, 20, 300, 75), room('QS-4HXC-****', 0, 15, 300, -40)];
    for (let i = 59; i >= 0; i--) this.history.push(this.point(now - i * 2000));
    const seed: [number, LogLevel, string, string][] = [
      [900, 'INFO', 'server_started', ''], [610, 'INFO', 'room_created', 'room=QS-7K2M-****'], [580, 'INFO', 'participant_joined', 'room=QS-7K2M-**** count=18'],
      [420, 'SECURITY', 'request_refused', 'ip=203.0.113.x code=RATE_LIMITED reason=room:join'], [388, 'INFO', 'room_created', 'room=QS-B3TD-****'],
      [240, 'SECURITY', 'admin_login_failed', 'ip=127.0.0.x'], [225, 'INFO', 'room_created', 'room=QS-W8RN-****'], [150, 'WARNING', 'connection_error', 'ip=198.51.100.x reason=ping_timeout'],
      [95, 'SECURITY', 'request_refused', 'ip=203.0.113.x code=REPLAY_REJECTED reason=msg:send'], [60, 'ERROR', 'handler_failed', 'reason=room:join'], [40, 'INFO', 'room_closed', 'room=QS-4HXC-**** reason=expired'],
    ];
    for (const [ago, level, event, detail] of seed) this.add(level, event, detail, now - ago * 1000);
  }

  private team: AccountInfo[] = ([['SOC Analyst 1', 'SOC analyst', 'active'], ['Incident Responder 1', 'Incident responder', 'active'], ['Security Manager 1', 'Security manager', 'active'], ['Legal Counsel', 'Legal', 'invited']] as const)
    .map(([name, role, status], i) => ({ id: `sim-${i}`, name, role, status, createdAt: Date.now() }));
  async accounts() { return [...this.team]; }

  async login() {}
  async logout() {}
  async logs() { return [...this.entries].reverse(); }

  async snapshot(): Promise<AdminSnapshot> {
    const now = Date.now();
    this.history.push(this.point(now));
    this.history = this.history.slice(-60);
    this.relayed += Math.floor(Math.random() * 4);
    if (Math.random() < 0.06) { this.sec.rateLimited++; this.add('SECURITY', 'request_refused', 'ip=203.0.113.x code=RATE_LIMITED reason=msg:send'); }
    for (const r of this.rooms) {
      if (r.closedAt) continue;
      const left = r.expiresAt - now;
      if (left <= 0) {
        Object.assign(r, { status: 'expired', participants: 0, closedAt: r.expiresAt });
        if (r.ref !== 'QS-4HXC-****') { this.closed++; this.add('INFO', 'room_closed', `room=${r.ref} reason=expired`); }
      } else r.status = left <= 30_000 ? 'expiring' : 'active';
    }
    const last = this.history.at(-1)!, live = this.rooms.filter((r) => !r.closedAt), people = live.reduce((n, r) => n + r.participants, 0), gb = 1024 ** 3;
    return {
      simulated: true, now,
      status: {
        backend: { state: 'online', detail: 'Simulated' }, realtime: { state: 'online', detail: 'Simulated' },
        https: { state: 'online', detail: 'Simulated' }, firewall: { state: 'online', detail: 'Simulated' }, uptimeSec: Math.floor((now - this.startedAt) / 1000),
      },
      system: {
        platform: 'Debian (simulated)', cpuModel: 'Intel Pentium (simulated)', cores: 2, cpuPercent: last.cpu, ramTotal: 4 * gb, ramUsed: (last.ram / 100) * 4 * gb,
        diskTotal: 500 * gb, diskUsed: 21 * gb, netRxPerSec: last.rx, netTxPerSec: last.tx,
        process: { pid: 1042, node: 'simulated', rssBytes: 96 * 1024 ** 2, heapUsedBytes: 31 * 1024 ** 2, eventLoopLagMs: 1.2 }, history: this.history,
      },
      rooms: this.rooms, security: this.sec,
      totals: { activeRooms: live.length, participants: people, sockets: people, relayedEnvelopes: this.relayed, roomsCreated: this.closed + live.length, roomsClosed: this.closed },
      network: { publicPort: 3001, adminBind: '127.0.0.1:3002', publicUrl: 'https://qssr.example', websocketClients: people, pollingClients: 0, interfaces: [{ name: 'lo', address: '127.0.0.1', family: 'IPv4' }, { name: 'enp2s0', address: '192.0.2.10', family: 'IPv4' }] },
      settings: [
        { key: 'PORT', value: '3001', reloadable: false }, { key: 'ADMIN_HOST : ADMIN_PORT', value: '127.0.0.1:3002', reloadable: false }, { key: 'Room capacity ceiling', value: '20', reloadable: false },
        { key: 'MAX_ROOMS', value: '25', reloadable: true }, { key: 'MESSAGES_PER_10_SEC', value: String(this.limits), reloadable: true }, { key: 'MAX_ENVELOPE_BYTES', value: '32768', reloadable: true },
      ],
    };
  }

  async act(a: AdminAction): Promise<{ enrollUrl?: string }> {
    if (a.action === 'account_invite') this.team.push({ id: `sim-${Date.now()}`, name: a.name, role: a.role, status: 'invited', createdAt: Date.now() });
    if (a.action === 'account_revoke') this.team = this.team.filter((x) => x.id !== a.id);
    if (a.action === 'account_link') this.team = this.team.map((x) => (x.id === a.id ? { ...x, status: 'invited' } : x));
    this.add('SECURITY', `admin_${a.action}`, a.action === 'end_room' ? `room=${a.ref}` : 'simulated, nothing was changed');
    if (a.action !== 'end_room') return a.action === 'account_invite' || a.action === 'account_link' ? { enrollUrl: 'https://qssr.example/enroll#simulated-link-does-not-work' } : {};
    const r = this.rooms.find((x) => x.ref === a.ref);
    if (r) { Object.assign(r, { status: 'ended', participants: 0, closedAt: Date.now() }); this.closed++; this.add('INFO', 'room_closed', `room=${a.ref} reason=ended_by_admin`); }
    return {};
  }

  private add(level: LogLevel, event: string, detail: string, at = Date.now()) { this.entries.push({ id: this.nextLog++, at, level, event, detail }); }
  private point(at: number): MetricPoint {
    const w = (p: number) => Math.sin(at / p);
    return { at, cpu: Math.round((17 + 6 * w(9000) + 4 * w(2300)) * 10) / 10, ram: Math.round((38 + 1.5 * w(21000)) * 10) / 10, rx: Math.round(14000 + 6000 * w(5000)), tx: Math.round(52000 + 21000 * w(4100)) };
  }
}
