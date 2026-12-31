import { KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Alert, Button } from '../components/ui.js';
import { beginEnrollment, finishEnrollment, passkeysAvailable, signIn, type Enrollment } from '../services/auth.js';
import { useSession } from '../services/session.js';

const Unavailable = () => <div className="mt-6"><Alert>Passkeys work only on a page opened with https:// or http://localhost, in a current browser.</Alert></div>;

export function SignIn() {
  const { mode, member, refreshMember } = useSession();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (member.account) return <Navigate to="/" replace />;
  return (
    <div className="mx-auto max-w-lg px-4 py-8 sm:py-12 short:py-6">
      <h1 className="text-[clamp(1.6rem,1.2rem+1.8vw,2.25rem)] leading-tight font-semibold">Team member sign-in</h1>
      <p className="mt-2 text-dim">Your passkey is separate from your company account. It keeps working when company passwords have been stolen.</p>
      {mode === 'demo' ? <div className="mt-6"><Alert tone="demo">Sign-in needs a real server. Demo mode has no accounts.</Alert></div>
        : !passkeysAvailable() ? <Unavailable /> : (
          <>
            {error && <div className="mt-6"><Alert>{error}</Alert></div>}
            <Button className="mt-8 w-full" disabled={busy} onClick={async () => {
              setBusy(true);
              setError('');
              try { await signIn(); await refreshMember(); navigate('/'); }
              catch (e) { setError((e as Error).message); }
              finally { setBusy(false); }
            }}><KeyRound aria-hidden className="size-4" />{busy ? 'Waiting for your passkey' : 'Sign in with a passkey'}</Button>
            <p className="mt-6 text-dim">No passkey yet? Your QSSR administrator can send you an invitation link.{!member.required && ' You can also join a room as a guest, without signing in.'}</p>
          </>
        )}
    </div>
  );
}

export function Enroll() {
  const { refreshMember } = useSession();
  const [code] = useState(() => location.hash.slice(1));
  const [invite, setInvite] = useState<Enrollment | null>(null);
  const [error, setError] = useState('');
  const [state, setState] = useState<'ready' | 'busy' | 'done'>('ready');
  const load = () => beginEnrollment(code).then(setInvite, (e: Error) => setError(e.message));
  useEffect(() => { void load(); }, []);
  if (state === 'done') return <Navigate to="/" replace />;
  return (
    <div className="mx-auto max-w-lg px-4 py-8 sm:py-12 short:py-6">
      <h1 className="text-3xl font-semibold">{invite ? `Welcome, ${invite.name}` : 'Team invitation'}</h1>
      {!passkeysAvailable() ? <Unavailable /> : (
        <>
          {invite && <p className="mt-2 text-dim">You were invited as <strong className="text-fg">{invite.role}</strong>. Create a passkey on this device to finish. You will use your fingerprint, face or device PIN, which never leaves the device.</p>}
          {!invite && !error && <p className="mt-2 text-dim">Checking your invitation</p>}
          {error && <div className="mt-6"><Alert>{error}</Alert></div>}
          {invite && <Button className="mt-8 w-full" disabled={state === 'busy'} onClick={async () => {
            setState('busy');
            setError('');
            try { await finishEnrollment(invite); await refreshMember(); setState('done'); }
            catch (e) { setError((e as Error).message); setState('ready'); void load(); } // a challenge works only once
          }}><KeyRound aria-hidden className="size-4" />{state === 'busy' ? 'Waiting for your device' : 'Create passkey'}</Button>}
        </>
      )}
    </div>
  );
}
