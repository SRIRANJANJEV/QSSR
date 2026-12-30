import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { MAX_NAME_LENGTH, normalizeRoomId, ROOM_ID_PATTERN, type Role } from '../../shared/protocol.js';
import { Field, inputClass, RoleField, useSubmit } from '../components/form.js';
import { Alert, Button, Panel } from '../components/ui.js';
import { DEMO_IDS } from '../services/demo-room-service.js';
import { useRoom, useSession } from '../services/session.js';

const SAMPLES: [string, string][] = [[DEMO_IDS.valid, 'Opens a room'], [DEMO_IDS.expired, 'Room expired'], [DEMO_IDS.full, 'Room full'], [DEMO_IDS.offline, 'Connection failed'], ['QS-0000-0000-0000-0000', 'Invalid room ID']];

export function JoinRoom() {
  const { mode } = useSession();
  const { service, state } = useRoom();
  const navigate = useNavigate();
  const { busy, error, setError, run } = useSubmit();
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  // The invitation keeps the ID after "#", which browsers never send to a web server.
  const [roomId, setRoomId] = useState(() => (location.hash ? normalizeRoomId(location.hash) : ''));
  useEffect(() => () => service.cancelJoin(), [service]); // leaving the page withdraws the request
  if (state.phase === 'active' && !busy) return <Navigate to="/room" replace />;
  if (state.phase === 'waiting') {
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <h1 className="text-3xl font-semibold">Waiting for the room creator</h1>
        <p role="status" className="mt-3 text-dim">Your request was sent as <strong className="text-fg">{name.trim()}</strong>. You enter automatically once the creator accepts it. Until then you cannot see anything in the room.</p>
        <Button variant="secondary" className="mt-8" onClick={() => service.cancelJoin()}>Stop waiting</Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-12">
      <h1 className="text-3xl font-semibold">Join a secure room</h1>
      <p className="mt-2 text-dim">You need the room ID or invitation link from the person who created the room. They decide whether to let you in.</p>
      <form className="mt-8 space-y-6" onSubmit={(e) => {
        e.preventDefault();
        const id = normalizeRoomId(roomId);
        if (!ROOM_ID_PATTERN.test(id)) { setError({ title: 'Invalid room ID', message: 'It should look like QS-7K2M-9XQ4-B3TD-W8RN.' }); return; }
        if (!role) return;
        void run(async () => { await service.join({ name: name.trim(), role, roomId: id }); navigate('/room'); });
      }}>
        <Field label="Display name" hint="Shown to everyone in the room. The server can see it too.">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required maxLength={MAX_NAME_LENGTH} pattern=".*\S.*" autoComplete="off" autoFocus />
        </Field>
        <RoleField value={role} onChange={setRole} />
        <Field label="Room ID">
          <input className={`${inputClass} font-mono`} value={roomId} onChange={(e) => setRoomId(e.target.value)} required placeholder="QS-XXXX-XXXX-XXXX-XXXX" autoComplete="off" spellCheck={false} />
        </Field>
        {error && <Alert><strong>{error.title}.</strong> {error.message}</Alert>}
        <Button type="submit" disabled={busy} className="w-full">{busy ? 'Checking room' : 'Join secure room'}</Button>
      </form>
      {mode === 'demo' && (
        <Panel className="mt-10 p-4">
          <h2 className="font-medium text-demo">Sample room IDs for the demo</h2>
          <ul className="mt-2">
            {SAMPLES.map(([id, label]) => (
              <li key={id}>
                <button type="button" onClick={() => { setRoomId(id); setError(null); }} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-4 rounded px-2 text-left hover:bg-raised">
                  <span className="font-mono text-sm">{id}</span><span className="text-sm text-dim">{label}</span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
