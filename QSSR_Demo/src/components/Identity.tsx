import { BadgeCheck, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { MAX_NAME_LENGTH, type Role } from '../../shared/protocol.js';
import { useSession } from '../services/session.js';
import { Field, inputClass, RoleField } from './form.js';
import { cx } from './ui.js';

export function MemberBadge({ member, className }: { member: boolean; className?: string }) {
  const Icon = member ? BadgeCheck : UserRound;
  return <span className={cx('inline-flex items-center gap-1 text-sm', member ? 'text-live' : 'text-demo', className)}><Icon aria-hidden className="size-3.5" />{member ? 'Team member' : 'Guest'}</span>;
}

export interface Person { name: string; role: Role | '' }
/** A signed-in member's name and role come from the account and cannot be changed here. */
export function IdentityFields({ value, onChange, autoFocus }: { value: Person; onChange: (p: Person) => void; autoFocus?: boolean }) {
  const { member, mode } = useSession();
  if (member.account) {
    return <div className="rounded-md border border-live/40 bg-live/10 p-3"><p className="font-medium">{member.account.name}, {member.account.role}</p><p className="mt-0.5 text-[0.9375rem] text-dim">Signed in. Others see you as a verified <MemberBadge member />.</p></div>;
  }
  if (member.required) return <p className="rounded-md border border-demo/40 bg-demo/10 p-3">This server is for team members. <Link to="/signin" className="text-cyan underline underline-offset-4">Sign in with your passkey</Link></p>;
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      <Field label="Display name" hint={<>Shown to everyone in the room. The server can see it too.{mode === 'live' && <> You will appear as a guest unless you <Link to="/signin" className="text-cyan underline underline-offset-4">sign in</Link>.</>}</>}>
        <input className={inputClass} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} required maxLength={MAX_NAME_LENGTH} pattern=".*\S.*" autoComplete="off" autoFocus={autoFocus} />
      </Field>
      <RoleField value={value.role} onChange={(role) => onChange({ ...value, role })} />
    </div>
  );
}
/** What to send; null while something is missing. */
export function usePerson(p: Person): { name: string; role: Role } | null {
  const { member } = useSession();
  if (member.account) return member.account;
  return !member.required && p.name.trim() && p.role ? { name: p.name.trim(), role: p.role } : null;
}
