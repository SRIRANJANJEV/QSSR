import { useState } from 'react';
import type { AccountInfo, Role } from '../../shared/protocol.js';
import { MAX_NAME_LENGTH } from '../../shared/protocol.js';
import { Field, inputClass, RoleField } from '../components/form.js';
import { Button, cx, Panel } from '../components/ui.js';
import type { AdminAction } from '../services/admin-service.js';

const STATUS: Record<AccountInfo['status'], [string, string]> = { active: ['Active', 'text-live'], invited: ['Invited', 'text-cyan'], link_expired: ['Link expired', 'text-demo'] };

export function TeamPage({ accounts, act }: { accounts: AccountInfo[]; act: (a: AdminAction) => void }) {
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role | ''>('');
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[1.7fr_1fr]">
      <Panel className="p-5">
        <h2 className="mb-2 font-semibold">Team accounts</h2>
        {accounts.length === 0 ? <p className="py-3 text-dim">No team members yet. Invite people before an incident, while you can still reach them safely.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-xl text-left">
              <thead className="text-sm text-dim"><tr className="border-b border-line">{['Name', 'Role', 'Status'].map((h) => <th key={h} className="py-2 pr-4 font-normal">{h}</th>)}<th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id} className="h-13 border-b border-line last:border-0">
                    <td className="pr-4 font-medium">{a.name}</td><td className="pr-4">{a.role}</td><td className={cx('pr-4', STATUS[a.status][1])}>{STATUS[a.status][0]}</td>
                    <td className="space-x-2 text-right whitespace-nowrap">
                      <Button variant="quiet" className="!min-h-9" aria-label={`New link for ${a.name}`} onClick={() => act({ action: 'account_link', id: a.id, name: a.name })}>New link</Button>
                      <Button variant="danger" className="!min-h-9" aria-label={`Remove ${a.name}`} onClick={() => act({ action: 'account_revoke', id: a.id, name: a.name })}>Remove</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 text-sm text-dim">Stored on this server: name, role and the public half of each passkey. No passwords, and no record of who was in which room.</p>
      </Panel>
      <Panel className="p-5">
        <h2 className="font-semibold">Invite a team member</h2>
        <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); if (role) { act({ action: 'account_invite', name: name.trim(), role }); setName(''); setRole(''); } }}>
          <Field label="Name"><input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required maxLength={MAX_NAME_LENGTH} pattern=".*\S.*" autoComplete="off" /></Field>
          <RoleField label="Role" value={role} onChange={setRole} />
          <Button type="submit" className="w-full">Create invitation</Button>
        </form>
      </Panel>
    </div>
  );
}
