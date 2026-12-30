import { useState, type ReactNode } from 'react';
import { ROLES, type Role } from '../../shared/protocol.js';
import { ServiceError } from '../services/room-service.js';

export const inputClass = 'mt-2 block min-h-11 w-full rounded-md border border-line bg-ink px-3 text-base text-fg placeholder:text-dim/70 focus:border-cyan focus:outline-none focus:ring-1 focus:ring-cyan';

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="block font-medium">{label}{children}{hint && <span className="mt-1.5 block text-sm font-normal text-dim">{hint}</span>}</label>;
}

export function RoleField({ value, onChange, label = 'Your role' }: { label?: string; value: Role | ''; onChange: (r: Role) => void }) {
  return (
    <Field label={label}>
      <select className={inputClass} value={value} required onChange={(e) => onChange(e.target.value as Role)}>
        <option value="" disabled>Choose a role</option>
        {ROLES.map((r) => <option key={r}>{r}</option>)}
      </select>
    </Field>
  );
}

const TITLES: Partial<Record<string, string>> = {
  INVALID_ROOM: 'Invalid room ID', ROOM_EXPIRED: 'Room expired', ROOM_FULL: 'Room full', CONNECTION_FAILED: 'Connection failed', RATE_LIMITED: 'Too many attempts', SIGN_IN_REQUIRED: 'Sign-in required', JOIN_DECLINED: 'Request declined',
};
export interface FormError { title: string; message: string }
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<FormError | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await fn(); }
    catch (e) {
      if (e instanceof ServiceError && e.code === 'CANCELLED') return;
      setError(e instanceof ServiceError ? { title: TITLES[e.code] ?? 'Request refused', message: e.message } : { title: 'Something went wrong', message: 'The room could not be opened. Try again.' });
    } finally { setBusy(false); }
  };
  return { busy, error, setError, run };
}
