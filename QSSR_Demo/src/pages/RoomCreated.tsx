import { ArrowRight } from 'lucide-react';
import { Link, Navigate } from 'react-router-dom';
import { buttonClass, CopyButton, mmss, Panel, useNow } from '../components/ui.js';
import { useRoom, useSession } from '../services/session.js';

export function RoomCreated() {
  const { mode } = useSession();
  const { state } = useRoom();
  const now = useNow();
  if (state.phase === 'closed') return <Navigate to="/expired" replace />;
  if (!state.room) return <Navigate to="/create" replace />;
  const { id, expiresAt, maxParticipants } = state.room;
  const invite = `${location.origin}/join#${id}`;
  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-12 short:py-6">
      <h1 className="text-[clamp(1.6rem,1.2rem+1.8vw,2.25rem)] leading-tight font-semibold">Your room is open</h1>
      <p className="mt-2 text-dim">Share the invitation through a channel you already trust. Anyone who has it can ask to join, and you accept or decline each person.</p>
      {state.incident?.title && <p className="mt-6 text-xl font-semibold wrap-anywhere">{state.incident.title}{state.incident.severity && <span className="ml-3 text-base font-normal text-dim">{state.incident.severity}</span>}</p>}
      <Panel className="mt-6 p-4 sm:p-6">
        <h2 className="text-sm text-dim">Room ID</h2>
        <p data-testid="room-id" className="mt-1 font-mono text-[clamp(1rem,5.2vw,1.625rem)] font-medium break-all text-cyan">{id}</p>
        <h2 className="mt-5 text-sm text-dim">Invitation link</h2>
        <p className="mt-1 font-mono text-sm break-all">{invite}</p>
        <div className="mt-6 grid gap-3 sm:flex">
          <CopyButton text={invite} label="Copy invitation" />
          <CopyButton text={id} label="Copy room ID" />
        </div>
        {mode === 'demo' && <p className="mt-4 text-sm text-demo">This room is simulated in your browser, so the invitation will not work for other people.</p>}
      </Panel>
      <dl className="mt-6 grid grid-cols-2 gap-6">
        <div><dt className="text-dim">Time remaining</dt><dd className="mt-1 font-mono text-3xl font-medium">{mmss(expiresAt - now - state.clockOffset)}</dd></div>
        <div><dt className="text-dim">Participants</dt><dd className="mt-1 font-mono text-3xl font-medium">{state.participants.length} / {maxParticipants}</dd></div>
      </dl>
      <Link to="/room" className={`${buttonClass()} mt-8 w-full sm:w-auto`}>Enter room <ArrowRight aria-hidden className="size-4" /></Link>
    </div>
  );
}
