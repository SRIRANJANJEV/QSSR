import { Code2, ListChecks, LogOut, Send, ShieldAlert, ShieldCheck, Users, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { EXPIRING_THRESHOLD_MS, MAX_MESSAGE_CHARS } from '../../shared/protocol.js';
import { Brand, ModeBanner } from '../components/Shell.js';
import { MemberBadge } from '../components/Identity.js';
import { TimelinePanel } from '../components/TimelinePanel.js';
import { JoinRequests } from '../components/JoinRequests.js';
import { Button, clock, CopyButton, cx, mmss, useNow } from '../components/ui.js';
import { ServiceError, type ChatMessage } from '../services/room-service.js';
import { useRoom, useSession } from '../services/session.js';

export function Room() {
  const { state } = useRoom();
  if (state.phase === 'closed') return <Navigate to="/expired" replace />;
  if (state.phase !== 'active') return <Navigate to="/" replace />;
  return <ActiveRoom />;
}

function useCountdown() {
  const { state } = useRoom();
  const now = useNow();
  const { createdAt, expiresAt } = state.room!;
  const left = Math.max(0, expiresAt - now - state.clockOffset);
  return { left, share: left / (expiresAt - createdAt), soon: left <= EXPIRING_THRESHOLD_MS };
}
function Timer() {
  const { left, soon } = useCountdown();
  return (
    <div className="text-right xl:flex xl:items-baseline xl:gap-3">
      <span data-testid="timer" className={cx('block font-mono text-2xl leading-none font-medium tabular-nums sm:text-3xl short:text-2xl', soon ? 'text-danger' : 'text-fg')}>{mmss(left)}</span>
      <span className={cx('text-sm max-xl:mt-1 max-xl:block max-xl:text-xs short:hidden', soon ? 'text-danger' : 'text-dim')}>{soon ? 'Room expiring' : <>left<span className="max-xl:hidden"> until this room expires</span></>}</span>
    </div>
  );
}
function TimeBar() {
  const { state } = useRoom();
  const { share, soon } = useCountdown();
  return (
    <>
      <div className="h-1 bg-raised" aria-hidden><div className={cx('h-full transition-[width] duration-300 ease-linear', soon ? 'bg-danger' : 'bg-cyan')} style={{ width: `${share * 100}%` }} /></div>
      {soon && <p role="status" className="bg-danger/15 px-4 py-2 text-center text-[0.9375rem] font-medium short:py-1 short:text-sm">This room is about to close. {state.timeline.length ? 'Export the timeline now if you need it: ' : 'Finish your last message: '}nothing can be recovered afterwards.</p>}
    </>
  );
}

function RoomActions() {
  const { service, state } = useRoom();
  const [confirm, setConfirm] = useState(false);
  const isHost = state.participants.find((p) => p.id === state.selfId)?.isHost;
  if (confirm) {
    return (
      <div className="flex items-center gap-2">
        <span className="text-sm max-xl:hidden">End the room for everyone?</span>
        <Button variant="danger" onClick={() => { setConfirm(false); void service.end().catch(() => {}); }}>End room</Button>
        <Button variant="quiet" onClick={() => setConfirm(false)}>Cancel</Button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1 sm:gap-2">
      {isHost && <Button variant="quiet" onClick={() => setConfirm(true)}><span>End<span className="max-sm:hidden"> room</span></span></Button>}
      <Button variant="secondary" onClick={() => service.leave()}><LogOut aria-hidden className="size-4 max-sm:hidden" />Leave</Button>
    </div>
  );
}

function ActiveRoom() {
  const { state } = useRoom();
  const [tab, setTab] = useState<'people' | 'timeline'>('people');
  const [open, setOpen] = useState(false); // only matters on narrow screens, where the panel slides over the chat
  const show = (t: typeof tab) => { setTab(t); setOpen(true); };
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    addEventListener('keydown', close);
    return () => removeEventListener('keydown', close);
  }, [open]);
  const online = state.connection === 'connected';
  return (
    <div className="relative flex h-dvh flex-col overflow-clip">
      <ModeBanner />
      <header className="border-b border-line bg-panel">
        {/* One row where it fits; on a narrow phone the controls move to a second row. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 short:py-1 xl:gap-x-6">
          <span className="max-xl:hidden"><Brand /></span>
          <span className="hidden lg:max-xl:block"><Brand compact /></span>
          <div className="min-w-0 flex-1">
            {state.incident?.title && <h1 className="flex items-baseline gap-2.5 font-sans font-semibold"><span className="truncate">{state.incident.title}</span>{state.incident.severity && <span className={cx('shrink-0 text-sm font-medium', ['High', 'Critical'].includes(state.incident.severity) ? 'text-danger' : 'text-dim')}>{state.incident.severity}</span>}</h1>}
            <span data-testid="room-id" className={cx('block truncate font-mono', state.incident?.title ? 'text-xs text-dim sm:text-sm' : 'text-sm sm:text-base')}>{state.room!.id}</span>
          </div>
          <span className="max-xl:hidden"><CopyButton variant="quiet" text={`${location.origin}/join#${state.room!.id}`} label="Copy invitation" /></span>
          <div className="sm:order-1"><Timer /></div>
          <div className="flex items-center gap-1 text-sm max-[23rem]:gap-0 max-sm:w-full sm:order-2 sm:gap-3">
            <span role="status" className={cx('flex items-center gap-2 max-sm:mr-auto', online ? 'text-live' : 'text-demo')}>
              <span aria-hidden className="size-2 rounded-full bg-current" /><span className={cx(online && 'max-[23rem]:sr-only sm:max-xl:sr-only')}>{online ? 'Connected' : 'Reconnecting'}</span>
            </span>
            <Link to="/security" className="inline-flex min-h-11 items-center text-dim hover:text-fg max-xl:hidden">Security</Link>
            <button type="button" onClick={() => show('people')} className="flex min-h-11 items-center gap-1.5 rounded-md px-2 whitespace-nowrap hover:bg-raised lg:hidden">
              <Users aria-hidden className="size-4" />{state.participants.length} / {state.room!.maxParticipants}<span className="sr-only">participants, show list</span>
            </button>
            <button type="button" onClick={() => show('timeline')} className="flex min-h-11 items-center gap-1.5 rounded-md px-2 hover:bg-raised lg:hidden">
              <ListChecks aria-hidden className="size-4" />{state.timeline.length}<span className="sr-only">timeline entries, show timeline</span>
            </button>
            <RoomActions />
          </div>
        </div>
        <TimeBar />
      </header>
      <JoinRequests />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col"><Messages /><Composer /></div>
        {open && <div aria-hidden onClick={() => setOpen(false)} className="fixed inset-0 z-10 bg-black/60 lg:hidden" />}
        <aside aria-label="Participants and timeline" className={cx('w-80 shrink-0 flex-col border-l border-line bg-panel lg:static lg:flex xl:w-96', open ? 'fixed inset-y-0 right-0 z-20 flex max-sm:w-full max-sm:border-l-0 sm:max-lg:w-96 max-lg:short:overflow-y-auto' : 'hidden')}>
          {open && <div className="shrink-0 lg:hidden"><ModeBanner /></div>}
          <div className="flex items-center gap-1 border-b border-line bg-panel p-2 max-lg:sticky max-lg:top-0 max-lg:z-10">
            {([['people', 'People', state.participants.length], ['timeline', 'Timeline', state.timeline.length]] as const).map(([id, label, n]) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)} className={cx('min-h-10 flex-1 rounded text-[0.9375rem]', tab === id ? 'bg-raised font-medium' : 'text-dim hover:text-fg')}>{label} <span className="font-mono text-dim">{n}</span></button>
            ))}
            <button type="button" onClick={() => setOpen(false)} aria-label="Close panel" className="grid size-11 place-items-center lg:hidden"><X className="size-5" /></button>
          </div>
          {tab === 'people' ? <People /> : <TimelinePanel />}
        </aside>
      </div>
    </div>
  );
}

function People() {
  const { service, state } = useRoom();
  const { mode } = useSession();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <div className="flex items-center justify-between border-b border-line px-4 py-2">
        <h2 className="flex min-h-11 items-center font-semibold">Participants</h2>
        <span data-testid="count" className="font-mono text-dim">{state.participants.length} / {state.room!.maxParticipants}</span>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto py-2 short:max-lg:flex-none short:max-lg:overflow-visible">
        {state.participants.map((p) => {
          const self = p.id === state.selfId, verified = state.verified.includes(p.id);
          const detail = [self && 'You', p.isHost && 'Host', !p.connected && 'Reconnecting'].filter(Boolean).join(', ');
          const row = (
            <>
              <span aria-hidden className={cx('size-2 shrink-0 rounded-full', p.connected ? 'bg-live' : 'bg-demo')} />
              <span className="min-w-0 flex-1 text-left"><span className="block truncate">{p.name}</span><span className="flex items-center gap-2 text-sm text-dim"><span className="truncate">{p.role}</span><MemberBadge member={p.member} className="shrink-0" /></span></span>
              {detail && <span className="text-sm text-dim">{detail}</span>}
              {mode === 'live' && !self && (verified ? <ShieldCheck aria-label="Verified by you" className="size-4 text-live" /> : <ShieldAlert aria-label="Not verified" className="size-4 text-demo" />)}
            </>
          );
          return (
            <li key={p.id}>
              {mode === 'live' && !self
                ? <button type="button" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)} className="flex min-h-12 w-full items-center gap-3 px-4 hover:bg-raised">{row}</button>
                : <div className="flex min-h-12 items-center gap-3 px-4">{row}</div>}
              {open === p.id && (
                <div className="mx-4 mb-3 rounded-md border border-line bg-ink p-3 text-sm">
                  <p className="text-dim">Safety number. Read it to {p.name} by phone or in person. It must match theirs.</p>
                  <p data-testid="safety" className="my-2.5 font-mono text-base leading-relaxed">{service.safetyNumber(p.id)}</p>
                  <Button variant="secondary" onClick={() => service.toggleVerified(p.id)}>{verified ? 'Remove verification' : 'It matches'}</Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className="border-t border-line px-4 py-3 text-sm text-dim">
        {mode === 'live' ? <>Guests chose their own name. Team members signed in, and the server vouches for them. Select someone to compare safety numbers.<span data-testid="keys" className="mt-1 block">Encryption keys renewed {state.keyChanges} {state.keyChanges === 1 ? 'time' : 'times'} in this room.</span></> : 'Everyone except you is simulated.'}
      </p>
    </>
  );
}

function Messages() {
  const { state } = useRoom();
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => { if (pinned.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [state.messages, state.typing]);
  useEffect(() => { // stay at the newest message when the expiry notice or keyboard shrinks the list
    const b = box.current!;
    const watch = new ResizeObserver(() => { if (pinned.current) b.scrollTop = b.scrollHeight; });
    watch.observe(b);
    return () => watch.disconnect();
  }, []);
  const typing = state.typing.map((id) => state.participants.find((p) => p.id === id)?.name).filter(Boolean);
  return (
    <>
      <div ref={box} tabIndex={0} role="log" aria-label="Messages" className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6"
        onScroll={(e) => { const b = e.currentTarget; pinned.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60; }}>
        <div className="mx-auto max-w-5xl space-y-4">
        {state.messages.map((m) => (m.kind === 'system'
          ? <p key={m.id} className="text-center text-sm text-dim">{m.text}</p>
          : <Bubble key={m.id} m={m} own={m.from === state.selfId} />))}
        </div>
      </div>
      <p aria-live="polite" className="mx-auto h-6 w-full max-w-5xl truncate px-4 text-sm text-dim">
        {typing.length > 0 && <>{typing.length > 2 ? `${typing.length} people are` : `${typing.join(' and ')} ${typing.length > 1 ? 'are' : 'is'}`} typing<span className="typing-dot"> …</span></>}
      </p>
    </>
  );
}

function Bubble({ m, own }: { m: ChatMessage; own: boolean }) {
  const [raw, setRaw] = useState(false);
  return (
    <article className={cx('flex flex-col', own ? 'items-end' : 'items-start')}>
      <p className="mb-1 flex flex-wrap items-center gap-x-3 text-sm text-dim">
        <span className="font-medium text-fg">{own ? 'You' : m.name}</span>
        <time dateTime={new Date(m.at).toISOString()}>{clock(m.at)}</time>
        {m.ciphertext
          ? <button type="button" onClick={() => setRaw(!raw)} aria-pressed={raw} className="inline-flex min-h-6 items-center gap-1 text-cyan hover:underline"><Code2 aria-hidden className="size-3.5" />{raw ? 'Show message' : 'What the server saw'}</button>
          : <span className="text-demo">Simulated, not encrypted</span>}
      </p>
      <p className={cx('max-w-[min(42rem,88%)] rounded-lg px-4 py-2.5 whitespace-pre-wrap wrap-anywhere', raw ? 'border border-cyan/50 bg-ink font-mono text-sm text-cyan' : own ? 'bg-[#124fb5]' : 'bg-raised')}>{raw ? m.ciphertext : m.text}</p>
    </article>
  );
}

function Composer() {
  const { service, state } = useRoom();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const typing = useRef(false);
  const idle = useRef<ReturnType<typeof setTimeout>>(undefined);
  const signal = (active: boolean) => {
    clearTimeout(idle.current);
    if (active !== typing.current) { typing.current = active; service.setTyping(active); }
    if (active) idle.current = setTimeout(() => signal(false), 2500);
  };
  useEffect(() => () => clearTimeout(idle.current), []);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body) return;
    setText('');
    setError('');
    signal(false);
    try { await service.send(body); }
    catch (err) { setText((t) => t || body); setError(err instanceof ServiceError ? err.message : 'The message could not be encrypted, so it was not sent.'); }
  };
  return (
    <form onSubmit={submit} className="border-t border-line bg-panel px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6 short:py-1.5">
      {error && <p role="alert" className="mb-2 text-sm text-danger">{error}</p>}
      <div className="mx-auto flex max-w-5xl items-end gap-2 sm:gap-3">
        <textarea aria-label="Message" rows={1} value={text} maxLength={MAX_MESSAGE_CHARS} placeholder="Write a message" autoFocus={matchMedia('(pointer: fine)').matches /* on touch screens it would open the keyboard */}
          onChange={(e) => { setText(e.target.value); signal(e.target.value !== ''); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
          className="field-sizing-content max-h-[min(10rem,30dvh)] min-h-11 min-w-0 flex-1 resize-none rounded-md border border-line bg-ink px-3 py-2.5 placeholder:text-dim/70 focus:border-cyan focus:outline-none" />
        <Button type="submit" disabled={!text.trim() || state.connection !== 'connected'}><Send aria-hidden className="size-4" /><span className="max-sm:sr-only">Send</span></Button>
      </div>
    </form>
  );
}
