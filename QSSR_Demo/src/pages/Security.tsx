import { Link } from 'react-router-dom';
import { Alert, buttonClass, cx, StatusLabel } from '../components/ui.js';
import { FEATURES } from '../features.js';
import { useRoom, useSession } from '../services/session.js';

const LIMITS = [
  ['A compromised device', 'If someone controls a participant\'s device, they can read messages after decryption.'],
  ['A convincing stranger', 'A guest with the room ID can ask to join under any name. The creator sees the guest label and has to recognize who is asking.'],
  ['A malicious server', 'It could try to swap public keys, or serve altered code. Comparing safety numbers detects the first, not the second. It could also claim that someone is a team member.'],
  ['The timeline depends on the host', 'The host is the creator, or their successor if they leave. The host\'s device puts entries in order and could refuse to record one. Everyone sees what was recorded and is warned if an entry differs from what its author sent.'],
  ['Metadata', 'The server sees display names, roles, IP addresses, timing, message sizes and who is in each room.'],
];

export function Security() {
  const { mode } = useSession();
  const { state } = useRoom();
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:py-12 short:py-6">
      <h1 className="text-[clamp(1.6rem,1.2rem+1.8vw,2.25rem)] leading-tight font-semibold">Session security</h1>
      <p className="mt-2 max-w-2xl text-dim">What protects a room today, what is only simulated, and what is still missing.</p>
      <div className="mt-6">
        {mode === 'demo'
          ? <Alert tone="demo"><strong>You are in demo mode.</strong> No encryption takes place and there is no server. Use live mode to see the real implementation.</Alert>
          : <p className="rounded-md border border-live/40 bg-live/10 p-3">You are in live mode. Messages are end-to-end encrypted, but the design has not been independently reviewed.</p>}
      </div>
      <h2 className="mt-10 text-xl font-semibold">Status of each protection</h2>
      <p className="mt-1 text-sm text-dim">"Verified" means tested by this project's own automated tests, not by an outside auditor.</p>
      <ul className="mt-4 divide-y divide-line border-y border-line">
        {FEATURES.map((f) => (
          <li key={f.name} className="grid gap-x-6 gap-y-1 py-3.5 md:grid-cols-[1fr_15rem]">
            <div><h3 className="font-medium">{f.name}</h3><p className="text-[0.9375rem] text-dim">{f.plain}</p></div>
            <div className="md:text-right"><StatusLabel status={mode === 'live' ? f.live : f.demo} /></div>
          </li>
        ))}
      </ul>
      <h2 className="mt-12 text-xl font-semibold">Known limits</h2>
      <dl className="mt-4 grid gap-x-10 gap-y-6 sm:grid-cols-2">
        {LIMITS.map(([t, d]) => <div key={t}><dt className="font-medium">{t}</dt><dd className="mt-1 text-dim">{d}</dd></div>)}
      </dl>
      <Link to={state.phase === 'active' ? '/room' : '/'} className={cx(buttonClass('secondary'), 'mt-10')}>{state.phase === 'active' ? 'Back to room' : 'Back to start'}</Link>
    </div>
  );
}
