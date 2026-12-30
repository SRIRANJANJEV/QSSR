import { useState } from 'react';
import { useRoom } from '../services/session.js';
import { MemberBadge } from './Identity.js';
import { Button } from './ui.js';

/** Shown to the room creator on every page until each request is answered. */
export function JoinRequests() {
  const { service, state } = useRoom();
  const [error, setError] = useState('');
  if (!state.requests.length) return null;
  const decide = async (id: string, accept: boolean) => {
    setError('');
    try { await service.decide(id, accept); } catch (e) { setError((e as Error).message); }
  };
  return (
    <section aria-label="Requests to join" className="border-b border-cyan/50 bg-raised px-4 py-3">
      <div className="mx-auto max-w-4xl">
        <ul aria-live="polite" className="max-h-44 space-y-2 overflow-y-auto">
          {state.requests.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <span className="wrap-anywhere"><strong className="font-semibold">{r.name}</strong> ({r.role}) wants to join <MemberBadge member={r.member} className="ml-1.5" /></span>
              <span className="flex gap-2">
                <Button aria-label={`Accept ${r.name}`} onClick={() => void decide(r.id, true)}>Accept</Button>
                <Button aria-label={`Decline ${r.name}`} variant="secondary" onClick={() => void decide(r.id, false)}>Decline</Button>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-dim">{state.requests.some((r) => !r.member) ? 'Guests chose their own name, which is not proof of identity. Accept only people you are expecting.' : 'Team members signed in with their passkey.'}</p>
        {error && <p role="alert" className="mt-1 text-sm text-danger">{error}</p>}
      </div>
    </section>
  );
}
