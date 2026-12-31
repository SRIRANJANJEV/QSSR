import { TimerOff } from 'lucide-react';
import { Link } from 'react-router-dom';
import { buttonClass } from '../components/ui.js';
import { useRoom, useSession } from '../services/session.js';

const TEXT: Record<string, [string, string]> = {
  expired: ['This room has expired', 'Its deadline passed and it no longer accepts activity.'],
  ended_by_host: ['The room was ended', 'The room creator closed it before its deadline.'],
  ended_by_admin: ['The room was ended', 'A server administrator closed it.'],
  server_shutdown: ['The room was closed', 'The server stopped or restarted. Rooms are held in memory, so they do not survive a restart.'],
  access_revoked: ['Your access was removed', 'An administrator removed your team account or replaced its passkey.'],
  left: ['You left the room', 'The room may still be open for others until its deadline.'],
  session_lost: ['Your session ended', 'You were offline too long and your place in the room was released.'],
};

export function Expired() {
  const { mode } = useSession();
  const { state } = useRoom();
  const reason = state.closeReason ?? 'expired';
  const [title, text] = TEXT[reason];
  const others = reason === 'left' || reason === 'session_lost' || reason === 'access_revoked';
  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-16 short:py-6">
      <TimerOff aria-hidden className="size-10 text-demo" />
      <h1 className="mt-5 text-4xl font-semibold">{title}</h1>
      <p className="mt-3 text-lg text-dim">{text}</p>
      <h2 className="mt-10 text-xl font-semibold">What was cleared</h2>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-dim">
        {!others && <li>{mode === 'live' ? 'The server removed the room, its member list and its session tokens from memory.' : 'The simulated room and its participants were removed.'}</li>}
        <li>This page dropped its messages and timeline{mode === 'live' ? ' and overwrote its private key' : ''}.</li>
      </ul>
      <h2 className="mt-8 text-xl font-semibold">What this does not cover</h2>
      <ul className="mt-3 list-disc space-y-2 pl-5 text-dim">
        <li>Timeline files that participants exported. Check one with <Link to="/verify" className="text-cyan underline underline-offset-4">Check an exported timeline</Link>.</li>
        <li>Screenshots, photos, copied text or notes made by participants.</li>
        <li>Traces a browser or operating system may keep in memory or swap. This is not forensic erasure.</li>
        {mode === 'live' && !others && <li>For 10 minutes the server keeps a hash of the room ID, a masked reference and the room's timing and size, to report that it expired.</li>}
      </ul>
      <div className="mt-10 flex flex-wrap gap-3">
        <Link to="/create" className={buttonClass()}>Create a new room</Link>
        <Link to="/" className={buttonClass('secondary')}>Back to start</Link>
      </div>
    </div>
  );
}
