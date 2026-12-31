import { ArrowRight, Clock3, DatabaseZap, LockKeyhole, LogIn, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { buttonClass } from '../components/ui.js';

const STAGES = [
  ['Create', 'Pick a lifetime and a participant limit. You get a room ID to share.'],
  ['Collaborate', 'Up to 20 people exchange messages encrypted on their own devices.'],
  ['Expire', 'The server closes the room at its deadline. Nobody can extend it.'],
  ['Clear', 'Room state is dropped from server memory and from each open page.'],
];
const FEATURES = [
  { icon: LockKeyhole, title: 'End-to-end encryption', text: 'In live mode, messages are encrypted with AES-256-GCM before they leave your device, using keys agreed with X25519. The server relays data it cannot read.' },
  { icon: Clock3, title: 'Temporary collaboration rooms', text: 'Every room has a deadline from the moment it is created. When time is up the room is gone, along with its member list.' },
  { icon: DatabaseZap, title: 'Minimal server-side retention', text: 'There is no message database. Room state is held in memory while the room is open, and message contents are never logged.' },
];

export function Landing() {
  return (
    <>
      <section className="relative isolate overflow-hidden side:flex side:min-h-[min(46rem,calc(100svh-6.5rem))] side:items-center">
        <picture>
          <source media="(min-width: 64rem), (min-width: 40rem) and (orientation: landscape)" srcSet="/hero-wide-1440.webp 1440w, /hero-wide-2880.webp 2880w" sizes="100vw" type="image/webp" />
          <img src="/hero-tall.webp" width={1600} height={1280} fetchPriority="high" alt="A transparent shield in a secure room. Eight team members connect to it over encrypted links."
            className="h-[min(80vw,40svh)] w-full object-cover side:absolute side:inset-0 side:-z-10 side:h-full side:object-[70%_50%]" />
        </picture>
        {/* Keeps the text readable and melts the picture into the page. */}
        <div aria-hidden className="absolute inset-0 -z-10 hidden bg-[linear-gradient(90deg,var(--color-ink)_15%,transparent_58%),linear-gradient(0deg,var(--color-ink),transparent_22%)] side:block" />
        <div className="mx-auto w-full max-w-7xl px-4 pt-3 pb-10 sm:px-6 side:py-8">
          <div className="text-center side:text-left side:w-[46%]">
            <h1 className="text-[clamp(1.9rem,8.4vw,4.4rem)] leading-[1.02] font-bold tracking-tight side:whitespace-nowrap side:text-[clamp(1.75rem,3.7vw,3.3rem)]">QUANTUM SHIELD<span className="block text-cyan">SECURE ROOM</span></h1>
            <p className="mt-4 text-balance text-lg text-[#b9c8de] sm:text-xl side:mt-5 short:mt-2 short:text-base">Private. Encrypted. Temporary.<br />A closed room for sensitive teams.</p>
            <div className="mt-7 grid gap-3 sm:flex sm:flex-wrap short:mt-4 justify-center side:justify-start">
              <Link to="/create" className={buttonClass('primary')}><Plus aria-hidden className="size-4" />CREATE SECURE ROOM</Link>
              <Link to="/join" className={buttonClass('secondary')}><LogIn aria-hidden className="size-4" />JOIN SECURE ROOM</Link>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl px-4 sm:px-6">
      <section aria-labelledby="flow" className="border-t border-line py-10 sm:py-14">
        <h2 id="flow" className="text-2xl font-semibold">The life of a room</h2>
        <ol className="mt-7 grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
          {STAGES.map(([title, text], i) => (
            <li key={title}>
              <p className="flex items-center gap-3 text-lg font-semibold text-cyan uppercase">{title}{i < 3 && <ArrowRight aria-hidden className="size-5 text-dim" />}</p>
              <p className="mt-2 text-dim">{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section aria-label="Features" className="grid gap-x-10 gap-y-8 border-t border-line py-10 sm:py-14 md:grid-cols-3">
        {FEATURES.map(({ icon: Icon, title, text }) => (
          <div key={title}>
            <Icon aria-hidden className="size-6 text-cyan" />
            <h3 className="mt-4 text-lg font-semibold">{title}</h3>
            <p className="mt-2 text-dim">{text}</p>
          </div>
        ))}
      </section>

      <p className="border-t border-line py-8 text-dim">
        Prototype by team HELL FIRE. It has not had an independent security review, so do not use it for real incidents yet.{' '}
        <Link to="/security" className="text-cyan underline underline-offset-4">See what is implemented</Link>
      </p>
      </div>
    </>
  );
}
