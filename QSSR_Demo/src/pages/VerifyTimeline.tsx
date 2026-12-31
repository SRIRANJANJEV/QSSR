import { useState } from 'react';
import { EntryList } from '../components/TimelinePanel.js';
import { Field, inputClass } from '../components/form.js';
import { Alert, Panel } from '../components/ui.js';
import { shortFingerprint, verifyTimeline, type Verification } from '../services/timeline.js';

const hex = (s: string) => s.toLowerCase().replace(/[^0-9a-f]/g, '');

export function VerifyTimeline() {
  const [result, setResult] = useState<Verification | null>(null);
  const [noted, setNoted] = useState('');
  const code = hex(noted);
  const matches = result?.ok && code.length >= 20 && result.fingerprint.startsWith(code);
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12 short:py-6">
      <h1 className="text-[clamp(1.6rem,1.2rem+1.8vw,2.25rem)] leading-tight font-semibold">Check an exported timeline</h1>
      <p className="mt-2 text-dim">The file is read on this device only. It is not uploaded.</p>
      <div className="mt-8 grid gap-6 sm:grid-cols-2">
        <Field label="Timeline file"><input type="file" accept=".json,application/json" className={`${inputClass} py-2 text-sm`} onChange={async (e) => {
          const f = e.target.files?.[0];
          setResult(f ? (f.size > 2_000_000 ? { ok: false, problem: 'This file is too large to be a QSSR timeline.' } : verifyTimeline(await f.text())) : null);
        }} /></Field>
        <Field label="Fingerprint you noted" hint="The 20 characters shown in the room."><input className={`${inputClass} font-mono`} value={noted} onChange={(e) => setNoted(e.target.value)} autoComplete="off" spellCheck={false} /></Field>
      </div>
      {result && (
        <div className="mt-8 space-y-6">
          {!result.ok ? <Alert><strong>Check failed.</strong> {result.problem}</Alert>
            : matches ? <p role="status" className="rounded-md border border-live/40 bg-live/10 p-3"><strong className="text-live">Unchanged.</strong> The chain is intact and matches the fingerprint you noted.</p>
            : code.length >= 20 ? <Alert><strong>Different fingerprint.</strong> The chain is consistent, but this is not the timeline your fingerprint belongs to.</Alert>
            : <Alert tone="demo"><strong>Consistent, but not yet confirmed.</strong> Someone could rebuild a whole chain after changing it. Enter the fingerprint you noted in the room, or compare with another participant's export.</Alert>}
          {result.header && (
            <Panel className="p-5">
              <h2 className="text-xl font-semibold wrap-anywhere">{result.header.title || 'Untitled incident'}</h2>
              <p className="mt-1 text-dim">{result.header.severity && `${result.header.severity} severity. `}Room opened {new Date(result.header.createdAt).toLocaleString()}.{result.header.simulated && <span className="text-demo"> Simulated demo data.</span>}</p>
              {result.ok && <p className="mt-3 text-sm text-dim">Fingerprint <span className="font-mono text-fg">{shortFingerprint(result.fingerprint)}</span></p>}
              {result.entries && <div className="mt-3 border-t border-line"><EntryList entries={result.entries} brokenAt={result.ok ? undefined : result.brokenAt} /></div>}
            </Panel>
          )}
        </div>
      )}
    </div>
  );
}
