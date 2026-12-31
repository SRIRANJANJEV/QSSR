import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { MAX_ROOM_CAPACITY } from '../../shared/protocol.js';
import { MAX_TITLE, SEVERITIES } from '../services/timeline.js';
import { IdentityFields, usePerson, type Person } from '../components/Identity.js';
import { Field, inputClass, useSubmit } from '../components/form.js';
import { Alert, Button } from '../components/ui.js';
import { useRoom } from '../services/session.js';

const LIFETIMES: [number, string][] = [[60, '1 minute (quick demo)'], [300, '5 minutes'], [600, '10 minutes'], [900, '15 minutes'], [1800, '30 minutes'], [3600, '60 minutes']];

export function CreateRoom() {
  const { service, state } = useRoom();
  const navigate = useNavigate();
  const { busy, error, run } = useSubmit();
  const [who, setWho] = useState<Person>({ name: '', role: '' });
  const person = usePerson(who);
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState('');
  const [lifetimeSec, setLifetime] = useState(300);
  const [max, setMax] = useState(MAX_ROOM_CAPACITY);
  if (state.phase === 'active' && !busy) return <Navigate to="/created" replace />;

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:py-12 short:py-6">
      <h1 className="text-[clamp(1.6rem,1.2rem+1.8vw,2.25rem)] leading-tight font-semibold">Create an incident room</h1>
      <p className="mt-2 text-dim">The countdown starts as soon as the room is created and cannot be extended.</p>
      <form className="mt-8 space-y-6" onSubmit={(e) => {
        e.preventDefault();
        if (!person) return;
        void run(async () => { await service.create({ ...person, title: title.trim(), severity, lifetimeSec, maxParticipants: max }); navigate('/created'); });
      }}>
        <div className="grid gap-6 sm:grid-cols-[1fr_9rem]">
          <Field label="Incident name (optional)" hint="Encrypted for the people you accept. The server never sees it.">
            <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={MAX_TITLE} placeholder="INC-1042 Ransomware triage" autoComplete="off" autoFocus />
          </Field>
          <Field label="Severity">
            <select className={inputClass} value={severity} onChange={(e) => setSeverity(e.target.value)}><option value="">Not set</option>{SEVERITIES.map((s) => <option key={s}>{s}</option>)}</select>
          </Field>
        </div>
        <IdentityFields value={who} onChange={setWho} />
        <div className="grid gap-6 sm:grid-cols-2">
        <Field label="Room lifetime">
          <select className={inputClass} value={lifetimeSec} onChange={(e) => setLifetime(Number(e.target.value))}>
            {LIFETIMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Maximum participants" hint={`Including you. From 2 to ${MAX_ROOM_CAPACITY}.`}>
          <input className={inputClass} type="number" min={2} max={MAX_ROOM_CAPACITY} required value={max || ''} onChange={(e) => setMax(Number(e.target.value))} />
        </Field>
        </div>
        {error && <Alert><strong>{error.title}.</strong> {error.message}</Alert>}
        <Button type="submit" disabled={busy || !person} className="w-full">{busy ? 'Creating room' : 'Create secure room'}</Button>
      </form>
    </div>
  );
}
