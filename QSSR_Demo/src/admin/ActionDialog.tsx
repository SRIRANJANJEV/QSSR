import { useEffect, useRef, useState } from 'react';
import { Field, inputClass } from '../components/form.js';
import { Alert, Button, CopyButton } from '../components/ui.js';
import type { AdminAction, AdminService } from '../services/admin-service.js';

const TEXT: Record<AdminAction['action'], [title: string, body: string, button: string]> = {
  end_room: ['End this room?', 'Everyone in it is disconnected at once and its state is removed. This cannot be undone.', 'End room'],
  account_invite: ['Invite this person?', 'You get a link that works once, within 24 hours. Send it through a channel you trust: whoever opens it first becomes this team member.', 'Create invitation'],
  account_link: ['Create a new link?', 'Their current passkey stops working at once and they leave any room they are in. Use this for a lost or replaced device.', 'Create new link'],
  account_revoke: ['Remove this team member?', 'They are signed out and leave any room they are in at once. They can still ask to join as a guest if guests are allowed.', 'Remove member'],
  restart: ['Restart the backend?', 'All open rooms close, because rooms exist only in memory. Service returns in a few seconds if the supervisor or systemd is running.', 'Restart backend'],
  stop: ['Stop the backend?', 'All open rooms close and this dashboard goes offline. You can only start it again on the server itself.', 'Stop backend'],
  reload: ['Reload configuration?', 'Limits are read again from the .env file. Ports and credentials do not change. Open rooms are not affected.', 'Reload configuration'],
};

export function ActionDialog({ action, service, onClose }: { action: AdminAction; service: AdminService; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { ref.current?.showModal(); }, []);
  const [title, body, button] = TEXT[action.action];
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="dlg" className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-line bg-panel p-5 text-fg sm:p-6 backdrop:bg-black/70">
      <form onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try { const r = await service.act(action, password); if (r.enrollUrl) setLink(r.enrollUrl); else ref.current?.close(); }
        catch (err) { setError((err as Error).message); setPassword(''); setBusy(false); }
      }}>
        {link ? (
          <>
            <h2 id="dlg" className="text-xl font-semibold">Invitation ready</h2>
            <p className="mt-2 text-dim">This link is shown only now. It works once and expires in 24 hours.</p>
            <p data-testid="enroll-url" className="mt-4 rounded-md border border-line bg-ink p-3 font-mono text-sm break-all">{link}</p>
            <div className="mt-6 flex flex-wrap justify-end gap-3"><CopyButton text={link} label="Copy link" /><Button onClick={() => ref.current?.close()}>Done</Button></div>
          </>
        ) : <>
        <h2 id="dlg" className="text-xl font-semibold">{title}</h2>
        {'name' in action && <p className="mt-2 font-medium text-cyan">{action.name}{action.action === 'account_invite' && `, ${action.role}`}</p>}
        {action.action === 'end_room' && <p className="mt-2 font-mono text-cyan">{action.ref}</p>}
        <p className="mt-2 text-dim">{body}</p>
        <div className="mt-5">
          {service.simulated
            ? <Alert tone="demo">Demo mode: this changes simulated data only. A live server asks for the administrator password here.</Alert>
            : <Field label="Confirm with your administrator password"><input className={inputClass} type="password" autoComplete="current-password" required autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
        </div>
        {error && <div className="mt-4"><Alert>{error}</Alert></div>}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="quiet" onClick={() => ref.current?.close()}>Cancel</Button>
          <Button type="submit" variant="danger" disabled={busy}>{button}</Button>
        </div>
        </>}
      </form>
    </dialog>
  );
}
