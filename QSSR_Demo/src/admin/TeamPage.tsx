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
    <div className="grid grid-cols-1 items-start gap-4 sm:gap-5 xl:grid-cols-[1.7fr_1fr]">
      <Panel className="min-w-0 p-4 sm:p-5">
        <h2 className="mb-2 font-semibold">Team accounts</h2>
        {accounts.length === 0 ? <p className="py-3 text-dim">No team members yet. Invite people before an incident, while you can still reach them safely.</p> : (
          <div>
            <table role="table" className="w-full text-left max-sm:block">
              <thead className="text-sm text-dim max-sm:hidden"><tr className="border-b border-line">{['Name', 'Role', 'Status'].map((h) => <th key={h} className="py-2 pr-4 font-normal">{h}</th>)}<th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody role="rowgroup" className="max-sm:block">
                {accounts.map((a) => (
                  <tr role="row" key={a.id} className="h-13 border-b border-line last:border-0 max-sm:grid max-sm:h-auto max-sm:grid-cols-[1fr_auto] max-sm:gap-x-3 max-sm:gap-y-1 max-sm:py-3">
                    <td role="cell" className="pr-4 font-medium wrap-anywhere">{a.name}</td><td role="cell" className="pr-4 max-sm:order-1 max-sm:col-span-2 max-sm:text-dim">{a.role}</td><td role="cell" className={cx('pr-4 max-sm:pr-0', STATUS[a.status][1])}>{STATUS[a.status][0]}</td>
                    <td role="cell" className="space-x-2 text-right whitespace-nowrap max-sm:order-2 max-sm:col-span-2 max-sm:mt-1 max-sm:flex max-sm:gap-2 max-sm:space-x-0">
                      <Button variant="quiet" className="sm:!min-h-9 max-sm:flex-1" aria-label={`New link for ${a.name}`} onClick={() => act({ action: 'account_link', id: a.id, name: a.name })}>New link</Button>
                      <Button variant="danger" className="sm:!min-h-9 max-sm:flex-1" aria-label={`Remove ${a.name}`} onClick={() => act({ action: 'account_revoke', id: a.id, name: a.name })}>Remove</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-4 text-sm text-dim">Stored on this server: name, role and the public half of each passkey. No passwords, and no record of who was in which room.</p>
      </Panel>
      <Panel className="min-w-0 p-4 sm:p-5">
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
