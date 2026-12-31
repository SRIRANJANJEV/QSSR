import { useState, type ReactNode } from 'react';
import type { AdminRoom, AdminSnapshot, Health, LogEntry, LogLevel, MetricPoint, StatusItem } from '../../shared/protocol.js';
import { Button, clock, cx, mmss, Panel } from '../components/ui.js';
import type { AdminAction } from '../services/admin-service.js';

type Act = (a: AdminAction) => void;
const bytes = (n: number | null) => {
  if (n === null) return 'Not available';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = n < 1 ? 0 : Math.min(4, Math.floor(Math.log2(n) / 10));
  return `${(n / 1024 ** i).toFixed(i > 1 ? 1 : 0)} ${u[i]}`;
};
const rate = (n: number | null) => (n === null ? 'Not available' : `${bytes(n)}/s`);
const uptime = (s: number) => {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
};

const HEALTH: Record<Health, [string, string]> = {
  online: ['Online', 'text-live'], offline: ['Problem', 'text-danger'], unknown: ['Unknown', 'text-dim'], not_configured: ['Not configured', 'text-demo'],
};
function StatusRow({ name, item }: { name: string; item: StatusItem }) {
  const [label, color] = HEALTH[item.state];
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5">
      <span className="font-medium">{name}</span>
      <span className={cx('flex items-center gap-2', color)}><span aria-hidden className="size-2 rounded-full bg-current" />{label}</span>
      <span className="w-full text-sm text-dim">{item.detail}</span>
    </li>
  );
}
function Card({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return <Panel className={cx('min-w-0 p-4 sm:p-5', className)}><h2 className="mb-2 font-semibold">{title}</h2>{children}</Panel>;
}
function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-y divide-line">
      {rows.map(([k, v]) => <div key={k} className="flex flex-wrap justify-between gap-x-6 py-2.5"><dt className="text-dim">{k}</dt><dd className="font-mono text-[0.9375rem] wrap-anywhere">{v}</dd></div>)}
    </dl>
  );
}
function Meter({ label, percent, detail }: { label: string; percent: number | null; detail: string }) {
  return (
    <div className="py-2.5">
      <div className="flex justify-between"><span>{label}</span><span className="font-mono">{percent === null ? 'Not available' : `${percent.toFixed(0)}%`}</span></div>
      <div role="meter" aria-label={label} aria-valuenow={percent ?? 0} aria-valuemin={0} aria-valuemax={100} className="mt-1.5 h-2 overflow-hidden rounded-full bg-raised">
        <div className={cx('h-full rounded-full', (percent ?? 0) > 85 ? 'bg-danger' : 'bg-cyan')} style={{ width: `${percent ?? 0}%` }} />
      </div>
      <p className="mt-1.5 text-sm text-dim">{detail}</p>
    </div>
  );
}
function Chart({ title, points, pick, format, max }: { title: string; points: MetricPoint[]; pick: (p: MetricPoint) => number | null; format: (n: number) => string; max?: number }) {
  const vals = points.map(pick).filter((v): v is number => v !== null);
  const top = max ?? Math.max(1024, ...vals) * 1.15;
  const w = 300, h = 90;
  const line = vals.map((v, i) => `${(w - (vals.length - 1 - i) * (w / 59)).toFixed(1)},${(h - (v / top) * h).toFixed(1)}`).join(' ');
  return (
    <Panel className="p-4 sm:p-5">
      <div className="flex justify-between gap-4"><h2 className="font-semibold">{title}</h2><span className="font-mono">{vals.length ? format(vals.at(-1)!) : 'Not available'}</span></div>
      {vals.length > 1 ? (
        <>
          <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="mt-4 h-28 w-full" role="img" aria-label={`${title}, last two minutes. Highest ${format(Math.max(...vals))}.`}>
            {[0, 0.5, 1].map((t) => <line key={t} x1="0" x2={w} y1={h * t} y2={h * t} stroke="var(--color-line)" vectorEffect="non-scaling-stroke" />)}
            <polyline points={line} fill="none" stroke="var(--color-cyan)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
          <p className="mt-2 flex justify-between text-xs text-dim"><span>2 min ago</span><span>Scale 0 to {format(top)}</span><span>Now</span></p>
        </>
      ) : <p className="mt-4 text-sm text-dim">{points.length > 1 ? 'This operating system does not provide the measurement. It is read on Linux.' : 'Collecting the first measurements.'}</p>}
    </Panel>
  );
}

const ROOM_STATUS: Record<AdminRoom['status'], string> = { active: 'text-live', expiring: 'text-demo', expired: 'text-dim', ended: 'text-dim' };
function RoomTable({ rooms, now, act }: { rooms: AdminRoom[]; now: number; act: Act }) {
  if (!rooms.length) return <p className="py-3 text-dim">No rooms yet. They appear here as soon as someone creates one.</p>;
  return (
    <div>
      <table role="table" className="w-full text-left max-sm:block">
        <thead className="text-sm text-dim max-sm:hidden"><tr className="border-b border-line">{['Room', 'Status', 'Participants', 'Remaining', ''].map((h) => <th key={h} className="py-2 pr-4 font-normal">{h || <span className="sr-only">Actions</span>}</th>)}</tr></thead>
        <tbody role="rowgroup" className="max-sm:block">
          {rooms.map((r) => (
            <tr role="row" key={r.ref + r.createdAt} className="h-13 border-b border-line last:border-0 max-sm:grid max-sm:h-auto max-sm:grid-cols-[1fr_auto] max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1 max-sm:py-3">
              <td role="cell" className="pr-4 font-mono">{r.ref}</td>
              <td role="cell" className={cx('pr-4 capitalize max-sm:pr-0 max-sm:text-right', ROOM_STATUS[r.status])}>{r.status}</td>
              <td role="cell" className={cx('pr-4 font-mono', !!r.closedAt && 'max-sm:hidden')}>{r.closedAt ? '-' : `${r.participants} / ${r.maxParticipants}`}<span className="font-sans text-dim sm:hidden"> people</span></td>
              <td role="cell" className={cx('pr-4 font-mono max-sm:pr-0 max-sm:text-right', !!r.closedAt && 'max-sm:hidden')}>{r.closedAt ? '-' : mmss(r.expiresAt - now)}<span className="font-sans text-dim sm:hidden"> left</span></td>
              <td role="cell" className={cx('text-right max-sm:col-span-2 max-sm:mt-1', !!r.closedAt && 'max-sm:hidden')}>{!r.closedAt && <Button variant="danger" className="sm:!min-h-9 max-sm:w-full" onClick={() => act({ action: 'end_room', ref: r.ref, createdAt: r.createdAt })}>End room</Button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const LEVEL: Record<LogLevel, string> = { INFO: 'text-cyan', WARNING: 'text-demo', SECURITY: 'text-[#b79cf5]', ERROR: 'text-danger' };
function LogList({ logs }: { logs: LogEntry[] }) {
  if (!logs.length) return <p className="py-3 text-dim">Nothing recorded.</p>;
  return (
    <ol className="divide-y divide-line font-mono text-sm">
      {logs.map((l) => (
        <li key={l.id} className="flex flex-wrap gap-x-4 py-2">
          <time className="text-dim">{clock(l.at)}</time><span className={cx('w-18', LEVEL[l.level])}>{l.level}</span><span>{l.event}</span><span className="text-dim wrap-anywhere">{l.detail}</span>
        </li>
      ))}
    </ol>
  );
}

const pct = (a: number | null, b: number | null) => (a === null || b === null ? null : (a / b) * 100);

export function OverviewPage({ d, logs, act }: { d: AdminSnapshot; logs: LogEntry[]; act: Act }) {
  const s = d.system;
  return (
    <div className="grid grid-cols-1 gap-4 sm:gap-5 md:grid-cols-2 xl:grid-cols-[1fr_1fr_1.1fr]">
      <Card title="Service status">
        <ul className="divide-y divide-line">
          <StatusRow name="Backend" item={d.status.backend} /><StatusRow name="Socket.IO" item={d.status.realtime} />
          <StatusRow name="HTTPS" item={d.status.https} /><StatusRow name="Firewall" item={d.status.firewall} />
        </ul>
      </Card>
      <Card title="Server load">
        <Meter label="CPU" percent={s.cpuPercent} detail={`${s.cores} cores, ${s.cpuModel}`} />
        <Meter label="Memory" percent={pct(s.ramUsed, s.ramTotal)} detail={`${bytes(s.ramUsed)} of ${bytes(s.ramTotal)}`} />
        <Meter label="Disk" percent={pct(s.diskUsed, s.diskTotal)} detail={s.diskTotal ? `${bytes(s.diskUsed)} of ${bytes(s.diskTotal)}` : 'Not available'} />
      </Card>
      <Card title="Activity since start" className="md:max-xl:col-span-2">
        <Rows rows={[['Uptime', uptime(d.status.uptimeSec)], ['Active rooms', d.totals.activeRooms], ['Participants', d.totals.participants], ['Connected sockets', d.totals.sockets],
          ['Encrypted messages relayed', d.totals.relayedEnvelopes], ['Rooms created / closed', `${d.totals.roomsCreated} / ${d.totals.roomsClosed}`]]} />
      </Card>
      <Card title="Rooms" className="md:col-span-2"><RoomTable rooms={d.rooms.slice(0, 5)} now={d.now} act={act} /></Card>
      <Card title="Latest log entries" className="md:max-xl:col-span-2"><LogList logs={logs.slice(0, 6)} /></Card>
    </div>
  );
}
export function RoomsPage({ d, act }: { d: AdminSnapshot; act: Act }) {
  return (
    <Panel className="p-4 sm:p-5">
      <RoomTable rooms={d.rooms} now={d.now} act={act} />
      <p className="mt-4 text-sm text-dim">Room IDs are masked because a full ID is enough to ask to join. The names of people in a room are not sent to this dashboard. Closed rooms stay listed for 10 minutes.</p>
    </Panel>
  );
}
export function MonitoringPage({ d }: { d: AdminSnapshot }) {
  const s = d.system, p = (n: number) => `${n.toFixed(0)}%`;
  return (
    <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
      <Chart title="CPU utilization" points={s.history} pick={(x) => x.cpu} format={p} max={100} />
      <Chart title="Memory utilization" points={s.history} pick={(x) => x.ram} format={p} max={100} />
      <Chart title="Network received" points={s.history} pick={(x) => x.rx} format={rate} />
      <Chart title="Network sent" points={s.history} pick={(x) => x.tx} format={rate} />
      <Card title="Machine"><Rows rows={[['Operating system', s.platform], ['Processor', s.cpuModel], ['Memory', bytes(s.ramTotal)], ['Disk used', s.diskTotal ? `${bytes(s.diskUsed)} of ${bytes(s.diskTotal)}` : 'Not available']]} /></Card>
      <Card title="Node.js process"><Rows rows={[['Status', 'Running'], ['Process ID', s.process.pid], ['Version', s.process.node], ['Memory (RSS)', bytes(s.process.rssBytes)], ['Heap in use', bytes(s.process.heapUsedBytes)], ['Event loop delay', `${s.process.eventLoopLagMs} ms`]]} /></Card>
    </div>
  );
}
export function SecurityPage({ d, logs }: { d: AdminSnapshot; logs: LogEntry[] }) {
  const s = d.security;
  return (
    <div className="grid grid-cols-1 gap-4 sm:gap-5 xl:grid-cols-[1fr_1.4fr]">
      <Card title="Events since start">
        <Rows rows={[['Rate-limit events', s.rateLimited], ['Invalid requests', s.invalidRequests], ['Rejected connections', s.rejectedConnections], ['Failed administrator sign-ins', s.failedAdminLogins],
          ['Failed team sign-ins', s.failedSignIns],
          ['Failed room joins', s.failedJoins], ['Replayed messages rejected', s.replaysRejected], ['Connection errors', s.connectionErrors]]} />
      </Card>
      <Card title="Recent security events"><LogList logs={logs.filter((l) => l.level === 'SECURITY').slice(0, 15)} /></Card>
    </div>
  );
}
export function LogsPage({ logs }: { logs: LogEntry[] }) {
  const [level, setLevel] = useState<LogLevel | 'ALL'>('ALL');
  return (
    <Panel className="p-4 sm:p-5">
      <div role="group" aria-label="Filter by level" className="mb-3 flex flex-wrap gap-2">
        {(['ALL', 'INFO', 'WARNING', 'SECURITY', 'ERROR'] as const).map((l) => (
          <button key={l} type="button" aria-pressed={level === l} onClick={() => setLevel(l)} className={cx('min-h-10 rounded px-3 text-sm', level === l ? 'bg-cyan font-medium text-ink' : 'bg-raised text-dim hover:text-fg')}>{l}</button>
        ))}
      </div>
      <LogList logs={logs.filter((l) => level === 'ALL' || l.level === level)} />
      <p className="mt-4 text-sm text-dim">The last 500 entries are kept in memory. Message contents, keys, session tokens, display names and full room IDs are never logged.</p>
    </Panel>
  );
}
export function NetworkPage({ d }: { d: AdminSnapshot }) {
  const n = d.network;
  return (
    <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
      <Card title="Connections"><Rows rows={[['WebSocket clients', n.websocketClients], ['Long-polling clients', n.pollingClients], ['Receiving', rate(d.system.netRxPerSec)], ['Sending', rate(d.system.netTxPerSec)]]} /></Card>
      <Card title="Listeners"><Rows rows={[['User application', `port ${n.publicPort}`], ['Control center', n.adminBind], ['Public address', n.publicUrl ?? 'Not configured'], ['HTTPS check', d.status.https.detail]]} /></Card>
      <Card title="Network interfaces"><Rows rows={n.interfaces.map((i) => [`${i.name} (${i.family})`, i.address])} /></Card>
      <Card title="Reaching this server from the Internet">
        <p className="text-dim">A home connection needs a public IP address and port 443 forwarded to this machine. If the router's WAN address differs from the address a "what is my IP" site shows, the provider probably uses CGNAT and direct inbound connections will not work. This dashboard does not test that for you.</p>
      </Card>
    </div>
  );
}
export function PrivacyPage() {
  const col = (title: string, tone: string, items: string[]) => <Card title={title}><ul className={cx('list-disc space-y-2 pl-5', tone)}>{items.map((i) => <li key={i}><span className="text-fg">{i}</span></li>)}</ul></Card>;
  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-dim">The administrator can monitor operational metadata but cannot view plaintext message contents. The server never holds the keys, so there is no switch here that could reveal them.</p>
      <div className="grid grid-cols-1 gap-4 sm:gap-5 md:grid-cols-2">
        {col('Shown on this dashboard', 'marker:text-cyan', ['Masked room references', 'Participant counts and deadlines', 'System load and connection counts', 'Team accounts: names and roles', 'Security events with masked IP addresses'])}
        {col('Held in server memory while a room is open', 'marker:text-demo', ['Room ID and expiry time', 'Display names', 'Public keys', 'Hashes of session tokens', 'Encrypted messages, only while being relayed'])}
        {col('Kept on disk', 'marker:text-demo', ['Team accounts: name, role and public passkey', 'The hash of the administrator password', 'Nothing about rooms or messages'])}
        {col('Never available to the server', 'marker:text-live', ['Plaintext messages', 'Private keys', 'Derived encryption keys'])}
      </div>
      <Card title="Limits of this design">
        <p className="max-w-3xl text-dim">Someone who fully controls the server could observe metadata, serve modified web pages or try to swap public keys. Safety numbers help people detect swapped keys. Memory-only state reduces what is left behind but is not forensic erasure.</p>
      </Card>
    </div>
  );
}
export function SettingsPage({ d, act }: { d: AdminSnapshot; act: Act }) {
  const table = (reloadable: boolean) => <Rows rows={d.settings.filter((s) => s.reloadable === reloadable).map((s) => [s.key, s.value])} />;
  const ops: [AdminAction, string, string][] = [
    [{ action: 'reload' }, 'Reload configuration', 'Reads the limits again. Open rooms continue.'],
    [{ action: 'restart' }, 'Restart backend', 'Closes every room, then starts again.'],
    [{ action: 'stop' }, 'Stop backend', 'Closes every room and stays off.'],
  ];
  return (
    <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2">
      <Card title="Limits (can be reloaded)">{table(true)}<p className="mt-3 text-sm text-dim">Change these in the .env file on the server, then reload.</p></Card>
      <Card title="Fixed until restart">{table(false)}<p className="mt-3 text-sm text-dim">Credentials are never displayed.</p></Card>
      <Card title="Administrative actions" className="lg:col-span-2">
        <ul className="divide-y divide-line">
          {ops.map(([a, label, text]) => <li key={label} className="flex flex-wrap items-center justify-between gap-3 py-3"><span className="text-dim">{text}</span><Button variant={a.action === 'reload' ? 'secondary' : 'danger'} onClick={() => act(a)}>{label}</Button></li>)}
        </ul>
      </Card>
    </div>
  );
}
