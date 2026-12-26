import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { MAX_NAME_LENGTH, MAX_ROOM_CAPACITY } from '../../shared/protocol.js';
import { Field, inputClass, useSubmit } from '../components/form.js';
import { Alert, Button } from '../components/ui.js';
import { useRoom } from '../services/session.js';

const LIFETIMES: [number, string][] = [[60, '1 minute (quick demo)'], [300, '5 minutes'], [600, '10 minutes'], [900, '15 minutes'], [1800, '30 minutes'], [3600, '60 minutes']];

export function CreateRoom() {
  const { service, state } = useRoom();
  const navigate = useNavigate();
  const { busy, error, run } = useSubmit();
  const [name, setName] = useState('');
  const [lifetimeSec, setLifetime] = useState(300);
  const [max, setMax] = useState(MAX_ROOM_CAPACITY);
  if (state.phase === 'active' && !busy) return <Navigate to="/created" replace />;

  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <h1 className="text-3xl font-semibold">Create a secure room</h1>
      <p className="mt-2 text-dim">The countdown starts as soon as the room is created and cannot be extended.</p>
      <form className="mt-8 space-y-6" onSubmit={(e) => {
        e.preventDefault();
        void run(async () => { await service.create({ name: name.trim(), lifetimeSec, maxParticipants: max }); navigate('/created'); });
      }}>
        <Field label="Display name" hint="Shown to everyone in the room. The server can see it too.">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required maxLength={MAX_NAME_LENGTH} pattern=".*\S.*" autoComplete="off" autoFocus />
        </Field>
        <Field label="Room lifetime">
          <select className={inputClass} value={lifetimeSec} onChange={(e) => setLifetime(Number(e.target.value))}>
            {LIFETIMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Maximum participants" hint={`Including you. From 2 to ${MAX_ROOM_CAPACITY}.`}>
          <input className={inputClass} type="number" min={2} max={MAX_ROOM_CAPACITY} required value={max || ''} onChange={(e) => setMax(Number(e.target.value))} />
        </Field>
        {error && <Alert><strong>{error.title}.</strong> {error.message}</Alert>}
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Creating room' : 'Create secure room'}</Button>
      </form>
    </div>
  );
}
