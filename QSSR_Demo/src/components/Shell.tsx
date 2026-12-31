import { Menu, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useRoom, useSession } from '../services/session.js';
import { JoinRequests } from './JoinRequests.js';
import { cx } from './ui.js';

export function Brand({ sub, compact }: { sub?: string; compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <img src="/logo.svg" alt="" className="size-9 shrink-0" />
      {!compact && <span className="whitespace-nowrap"><span className="block font-display text-xl leading-none font-bold tracking-wide">QSSR</span><span className={cx('mt-1 block text-xs leading-none text-dim', !sub && 'max-sm:hidden')}>{sub ?? 'Quantum Shield Secure Room'}</span></span>}
    </span>
  );
}

export function ModeSwitch() {
  const { mode, setMode, server, recheck } = useSession();
  const { state } = useRoom();
  const locked = state.phase === 'active' || state.phase === 'waiting';
  const option = (m: 'demo' | 'live', label: string, disabled: boolean) => (
    <button type="button" aria-pressed={mode === m} disabled={disabled || locked} onClick={() => setMode(m)}
      className={cx('min-h-9 rounded px-3 text-sm font-medium', mode === m ? (m === 'demo' ? 'bg-demo text-ink' : 'bg-live text-ink') : 'text-dim enabled:hover:text-fg disabled:opacity-50')}>
      {label}
    </button>
  );
  return (
    <div className="flex items-center gap-2">
      {server === 'unreachable' && !locked && <button type="button" onClick={recheck} className="hidden min-h-9 text-sm text-dim underline underline-offset-4 hover:text-fg xl:block">Check for server</button>}
      <div role="group" aria-label="Data source" className="flex rounded-md border border-line bg-panel p-0.5">
        {option('demo', 'Demo', false)}
        {option('live', 'Live', server !== 'reachable')}
      </div>
    </div>
  );
}

/** Always visible, so simulated data can never be mistaken for the real thing. */
export function ModeBanner() {
  const { mode } = useSession();
  return mode === 'demo'
    ? <p className="bg-demo px-3 py-1.5 text-center text-sm font-medium text-ink short:py-0.5">DEMO MODE: simulated data<span className="sm:hidden">, not encrypted.</span><span className="max-sm:hidden">. Messages are not encrypted and never leave this browser.</span></p>
    : <p className="border-b border-live/30 bg-live/10 px-3 py-1.5 text-center text-sm text-live short:py-0.5">LIVE: connected to a QSSR server<span className="sm:hidden">. Not reviewed.</span><span className="max-sm:hidden">. Encryption is implemented but not independently reviewed.</span></p>;
}

export function Shell({ children }: { children: ReactNode }) {
  const { mode, member, signOut } = useSession();
  const { state } = useRoom();
  // In production the control center is a private listener, so it is only linked from the same machine.
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const [adminUrl] = useState(() => (import.meta.env.DEV ? '/admin.html' : 'http://localhost:3002/'));
  const [menu, setMenu] = useState(false);
  const link = ({ isActive }: { isActive: boolean }) => cx('inline-flex min-h-11 items-center text-[0.9375rem] hover:text-fg max-lg:min-h-12 max-lg:text-base', isActive ? 'text-fg' : 'text-dim');
  return (
    <div className="flex min-h-dvh flex-col">
      <ModeBanner />
      <header className="relative z-10 border-b border-line bg-ink">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 px-4 py-2 sm:px-6 lg:gap-x-6 short:py-1">
          <Link to="/" onClick={() => setMenu(false)} aria-label="Quantum Shield Secure Room, home" className="mr-auto"><Brand /></Link>
          <nav id="site-menu" aria-label="Main" className={cx('lg:order-none lg:flex lg:w-auto lg:items-center lg:gap-6 lg:border-0 lg:py-0', menu ? 'order-last mt-2 grid w-full gap-x-6 border-t border-line py-2 sm:grid-cols-2' : 'max-lg:hidden')}
            onClick={(e) => { if ((e.target as HTMLElement).closest('a')) setMenu(false); }}>
            <NavLink to="/security" className={link}>Security</NavLink>
            <NavLink to="/verify" className={link}>Check timeline</NavLink>
            {local && <a href={`${adminUrl}${mode === 'demo' ? '?mode=demo' : ''}`} className={link({ isActive: false })}>Control center</a>}
            {mode === 'live' && (member.account
              ? <span className="flex items-center gap-3 text-[0.9375rem]"><span className="max-w-48 truncate lg:max-w-36">{member.account.name}</span><button type="button" disabled={state.phase === 'active'} onClick={() => void signOut()} className="min-h-11 text-dim enabled:hover:text-fg disabled:opacity-50">Sign out</button></span>
              : <NavLink to="/signin" className={link}>Sign in</NavLink>)}
          </nav>
          <ModeSwitch />
          <button type="button" aria-label="Menu" aria-expanded={menu} aria-controls="site-menu" onClick={() => setMenu(!menu)} className="-mr-2 grid size-11 place-items-center lg:hidden">{menu ? <X className="size-6" /> : <Menu className="size-6" />}</button>
        </div>
      </header>
      <JoinRequests />
      <main className="flex-1 pb-[env(safe-area-inset-bottom)]">{children}</main>
    </div>
  );
}
