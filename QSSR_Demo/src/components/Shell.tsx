import { useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useRoom, useSession } from '../services/session.js';
import { JoinRequests } from './JoinRequests.js';
import { cx } from './ui.js';

export function Brand({ sub = 'Secure Room' }: { sub?: string }) {
  return (
    <span className="flex items-center gap-2.5">
      <img src="/icon.svg" alt="" className="size-8" />
      <span className="leading-tight"><span className="block font-semibold">Quantum Shield</span><span className="block text-xs text-dim">{sub}</span></span>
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
      {server === 'unreachable' && !locked && <button type="button" onClick={recheck} className="hidden min-h-9 text-sm text-dim underline underline-offset-4 hover:text-fg md:block">Check for server</button>}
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
    ? <p className="bg-demo px-4 py-1.5 text-center text-sm font-medium text-ink">DEMO MODE: simulated data. Messages are not encrypted and never leave this browser.</p>
    : <p className="border-b border-live/30 bg-live/10 px-4 py-1.5 text-center text-sm text-live">LIVE: connected to a QSSR server. Encryption is implemented but not independently reviewed.</p>;
}

export function Shell({ children }: { children: ReactNode }) {
  const { mode, member, signOut } = useSession();
  const { state } = useRoom();
  // In production the control center is a private listener, so it is only linked from the same machine.
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const [adminUrl] = useState(() => (import.meta.env.DEV ? '/admin.html' : 'http://localhost:3002/'));
  const link = ({ isActive }: { isActive: boolean }) => cx('inline-flex min-h-11 items-center text-[15px] hover:text-fg', isActive ? 'text-fg' : 'text-dim');
  return (
    <div className="flex min-h-dvh flex-col">
      <ModeBanner />
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-2">
          <Link to="/" aria-label="Quantum Shield Secure Room, home"><Brand /></Link>
          <div className="flex items-center gap-5">
            <NavLink to="/security" className={link}>Security</NavLink>
            <NavLink to="/verify" className={(s) => cx(link(s), 'max-md:hidden')}>Check timeline</NavLink>
            {local && <a href={`${adminUrl}${mode === 'demo' ? '?mode=demo' : ''}`} className={cx(link({ isActive: false }), 'max-sm:hidden')}>Control center</a>}
            {mode === 'live' && (member.account
              ? <span className="flex items-center gap-3 text-[15px]"><span className="max-w-36 truncate">{member.account.name}</span><button type="button" disabled={state.phase === 'active'} onClick={() => void signOut()} className="min-h-11 text-dim enabled:hover:text-fg disabled:opacity-50">Sign out</button></span>
              : <NavLink to="/signin" className={link}>Sign in</NavLink>)}
            <ModeSwitch />
          </div>
        </div>
      </header>
      <JoinRequests />
      <main className="flex-1">{children}</main>
    </div>
  );
}
