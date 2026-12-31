import { StrictMode, useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, FileText, LayoutDashboard, LogOut, Menu, Network, Settings, ShieldAlert, ShieldCheck, UserCog, Users, X } from 'lucide-react';
import type { AccountInfo, AdminSnapshot, LogEntry } from '../../shared/protocol.js';
import { Field, inputClass } from '../components/form.js';
import { Brand } from '../components/Shell.js';
import { Alert, Button, cx, Panel } from '../components/ui.js';
import '../index.css';
import { AdminError, DemoAdminService, LiveAdminService, type AdminAction, type AdminService } from '../services/admin-service.js';
import { ActionDialog } from './ActionDialog.js';
import { TeamPage } from './TeamPage.js';
import { LogsPage, MonitoringPage, NetworkPage, OverviewPage, PrivacyPage, RoomsPage, SecurityPage, SettingsPage } from './pages.js';

const NAV = [
  ['overview', 'Server overview', LayoutDashboard], ['rooms', 'Active rooms', Users], ['team', 'Team accounts', UserCog], ['system', 'System monitoring', Activity], ['security', 'Security monitoring', ShieldAlert],
  ['logs', 'Server logs', FileText], ['network', 'Network status', Network], ['privacy', 'Privacy architecture', ShieldCheck], ['settings', 'Server settings', Settings],
] as const;
type PageId = (typeof NAV)[number][0];

const live = new LiveAdminService(), demo = new DemoAdminService();
const pageFromHash = (): PageId => NAV.find(([id]) => id === location.hash.slice(1))?.[0] ?? 'overview';

function App() {
  const [service, setService] = useState<AdminService | null>(() => (new URLSearchParams(location.search).get('mode') === 'demo' ? demo : null));
  const exit = useCallback(() => setService(null), []);
  return service ? <Dashboard key={String(service.simulated)} service={service} onExit={exit} /> : <Login onEnter={setService} />;
}

function Login({ onEnter }: { onEnter: (s: AdminService) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { live.snapshot().then(() => onEnter(live), () => {}); }, [onEnter]); // resume an existing session
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-8 sm:py-12">
      <Brand sub="Server Control Center" />
      <h1 className="mt-8 text-3xl font-semibold">Administrator sign-in</h1>
      <form className="mt-6 space-y-5" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try { await live.login(username, password); onEnter(live); }
        catch (err) { setError((err as Error).message); setPassword(''); }
        finally { setBusy(false); }
      }}>
        <Field label="Username"><input className={inputClass} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required autoFocus /></Field>
        <Field label="Password"><input className={inputClass} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
        {error && <Alert>{error}</Alert>}
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Signing in' : 'Sign in'}</Button>
      </form>
      <Panel className="mt-8 p-4">
        <h2 className="font-medium text-demo">No server yet?</h2>
        <p className="mt-1 text-dim">Demo mode shows the same screens with simulated numbers. It cannot see or control a real server.</p>
        <Button variant="secondary" className="mt-3" onClick={() => onEnter(demo)}>Open demo dashboard</Button>
      </Panel>
    </main>
  );
}

function Dashboard({ service, onExit }: { service: AdminService; onExit: () => void }) {
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [data, setData] = useState<AdminSnapshot | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [offline, setOffline] = useState(false);
  const [action, setAction] = useState<AdminAction | null>(null);
  const [menu, setMenu] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [s, l, t] = await Promise.all([service.snapshot(), service.logs(), service.accounts()]);
      setAccounts(t);
      setData(s); setLogs(l); setOffline(false);
    } catch (e) { if (e instanceof AdminError && e.status === 401) onExit(); else setOffline(true); }
  }, [service, onExit]);
  useEffect(() => { void refresh(); const t = setInterval(refresh, 2000); return () => clearInterval(t); }, [refresh]);
  useEffect(() => { const f = () => setPage(pageFromHash()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);

  return (
    <div className="flex min-h-dvh flex-col">
      {service.simulated
        ? <p className="bg-demo px-4 py-1.5 text-center text-sm font-medium text-ink">DEMO MODE: every number on this dashboard is simulated.</p>
        : offline
          ? <p role="alert" className="bg-danger px-4 py-1.5 text-center text-sm font-medium text-ink">The backend is not responding. Values below are the last ones received.</p>
          : <p className="border-b border-live/30 bg-live/10 px-4 py-1.5 text-center text-sm text-live">LIVE: measured on this server, refreshed every 2 seconds.</p>}
      <div className="flex flex-1 max-lg:flex-col">
        <aside className="shrink-0 border-line bg-panel max-lg:sticky max-lg:top-0 max-lg:z-10 max-lg:border-b lg:w-64 lg:border-r">
          <div className="max-lg:max-h-dvh max-lg:overflow-y-auto lg:sticky lg:top-0 lg:max-h-dvh lg:overflow-y-auto">
          <div className="flex items-center justify-between px-4 py-2 lg:py-4">
            <Brand sub="Server Control Center" />
            <button type="button" aria-expanded={menu} aria-label="Menu" onClick={() => setMenu(!menu)} className="grid size-11 place-items-center lg:hidden">{menu ? <X className="size-5" /> : <Menu className="size-5" />}</button>
          </div>
          <nav aria-label="Control center" className={cx('gap-x-2 px-2 pb-4 sm:max-lg:grid-cols-2 lg:block', menu ? 'max-lg:grid' : 'hidden')}>
            {NAV.map(([id, label, Icon]) => (
              <a key={id} href={`#${id}`} onClick={() => setMenu(false)} aria-current={page === id ? 'page' : undefined}
                className={cx('flex min-h-11 items-center gap-3 rounded-md px-3 text-[0.9375rem]', page === id ? 'bg-raised font-medium text-fg' : 'text-dim hover:text-fg')}>
                <Icon aria-hidden className={cx('size-4.5', page === id && 'text-cyan')} />{label}
              </a>
            ))}
            <button type="button" onClick={async () => { await service.logout().catch(() => {}); onExit(); }} className="flex min-h-11 w-full lg:mt-3 items-center gap-3 rounded-md px-3 text-[0.9375rem] text-dim hover:text-fg">
              <LogOut aria-hidden className="size-4.5" />{service.simulated ? 'Leave demo' : 'Sign out'}
            </button>
          </nav>
          </div>
        </aside>
        <main className="min-w-0 flex-1 p-4 sm:p-6 xl:p-8">
          <h1 className="mb-4 text-2xl sm:mb-6 font-semibold">{NAV.find(([id]) => id === page)![1]}</h1>
          {!data ? <p className="text-dim">Loading server status</p>
            : page === 'overview' ? <OverviewPage d={data} logs={logs} act={setAction} />
            : page === 'rooms' ? <RoomsPage d={data} act={setAction} />
            : page === 'team' ? <TeamPage accounts={accounts} act={setAction} />
            : page === 'system' ? <MonitoringPage d={data} />
            : page === 'security' ? <SecurityPage d={data} logs={logs} />
            : page === 'logs' ? <LogsPage logs={logs} />
            : page === 'network' ? <NetworkPage d={data} />
            : page === 'privacy' ? <PrivacyPage />
            : <SettingsPage d={data} act={setAction} />}
        </main>
      </div>
      {action && <ActionDialog action={action} service={service} onClose={() => { setAction(null); void refresh(); }} />}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
