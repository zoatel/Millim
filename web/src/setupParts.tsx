// Pieces shared by the first-time setup and Settings: card digits, a day of the month, connecting the iPhone.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Check, Share, SquarePlus, X } from 'lucide-preact';
import { encode } from 'uqr';
import { api, getToken } from './api.ts';
import { onIphone } from './device.ts';
import { Fold } from './ui.tsx';

export const ordinal = (d: number) => `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`;

/** Last-4-digit chips: type four digits and they become a chip. `onPending` reports digits still being typed. */
export function DigitChips({ value, onChange, onPending, label }: { value: string[]; onChange: (v: string[]) => void; onPending?: (typing: boolean) => void; label: string }) {
  const [digits, setDigits] = useState('');
  const type = (raw: string) => {
    let v = raw.replace(/\D/g, '').slice(0, 4);
    if (v.length === 4) { if (!value.includes(v)) onChange([...value, v]); v = ''; }
    setDigits(v); onPending?.(v !== '');
  };
  return (
    <div class="chip-input">
      {value.map(n => <span class="num-chip" key={n}>••{n}<button type="button" aria-label={`Remove ${n}`} onClick={() => onChange(value.filter(x => x !== n))}><X size={13} /></button></span>)}
      <input class="num" inputMode="numeric" maxLength={4} aria-label={label} placeholder={value.length ? 'Add' : 'Last 4 digits'} value={digits} onInput={e => type((e.target as HTMLInputElement).value)} />
    </div>
  );
}

export function DaySelect({ label, value, onChange }: { label: string; value?: number; onChange: (d: number) => void }) {
  return (
    <label class="field"><span>{label}</span>
      <select class="control" value={value ?? ''} onChange={e => onChange(Number((e.target as HTMLSelectElement).value))}>
        {!value && <option value="">Choose</option>}{Array.from({ length: 31 }, (_, i) => i + 1).map(d => <option key={d} value={d}>the {ordinal(d)}</option>)}</select></label>
  );
}
/** The day a card's statement closes ↔ the day its cycle starts (the day after). */
export const closesOn = (cycleStart?: number) => (cycleStart ? (cycleStart === 1 ? 31 : cycleStart - 1) : undefined);
export const cycleFrom = (closes: number) => (closes === 31 ? 1 : closes + 1);

function CopyRow({ label, value, show }: { label: string; value: string; show: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'shown'>('idle');
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setState('copied'); setTimeout(() => setState('idle'), 2000); }
    catch { setState('shown'); } // no clipboard here: show it, to select by hand
  };
  return (
    <div class="copy-row">
      <span class="tx-main"><span class="name">{label}</span>
        {state === 'shown' ? <input class="control" readOnly value={value} onFocus={e => (e.target as HTMLInputElement).select()} /> : <span class="sub">{show}</span>}</span>
      <button type="button" class="btn sm" onClick={copy}>{state === 'copied' ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

const Step = ({ n, title, children, open }: { n: number; title: string; children: ComponentChildren; open?: boolean }) => <li><Fold title={`${n}. ${title}`} open={open}>{children}</Fold></li>;

/** The ready-made shortcut (an iCloud link, the same for everyone: it holds no address and no key). Empty until it's published:
 *  then the steps say how to make it by hand. How to make and publish it: docs/shortcut.md */
const SHORTCUT = 'https://www.icloud.com/shortcuts/c83c287cdff0436fb6c3193a2af1ef9a';
const NAME = 'Millim SMS';

/** How bank messages reach Millim: a private link, the shortcut and its two automations, with a live "it works" line. */
export function ConnectPhone({ watch, manage }: { watch?: boolean; manage?: boolean }) {
  const [seen, setSeen] = useState<string | null>(null);
  const [link, setLink] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const getLink = (fresh = false) => api<{ link: string }>('phone', fresh ? { body: {} } : undefined).then(p => { setLink(p.link); setErr(null); setAsking(false); }).catch(e => setErr(String((e as Error).message)));
  useEffect(() => { getLink(); }, []);
  useEffect(() => {
    if (!watch) return;
    let on = true, first: string | null | undefined;
    const look = () => api<{ lastTest: string | null; lastSms: string | null }>('settings').then(s => {
      const now = [s.lastTest, s.lastSms].filter(Boolean).sort().at(-1) ?? null;
      if (first === undefined) first = now;
      if (on && now && now !== first) setSeen(now);
    }).catch(() => {});
    look(); const t = setInterval(look, 4000);
    return () => { on = false; clearInterval(t); };
  }, [watch]);
  const steps = (
    <>
      <p class="meta-line flush">A shortcut on your iPhone passes each bank message to Millim. It uses this private link.</p>
      <div class="copy-list">{link ? <CopyRow label="Your private link" value={link} show={`${location.host}/…${link.slice(-4)}`} /> : <div class="copy-row"><span class="sub">{err ?? 'Getting your link…'}</span></div>}</div>
      <ol class="steps">
        <Step n={1} open title={SHORTCUT ? 'Add the shortcut' : `Make the shortcut “${NAME}”`}>
          {SHORTCUT
            ? <><p>Copy your link above, then add the shortcut. When it asks for the link, paste it.</p><a class="btn full" href={SHORTCUT} target="_blank" rel="noreferrer">Get the shortcut</a></>
            : <ul>
                <li><b>Text</b>: paste your link.</li>
                <li><b>Get Contents of URL</b>: choose the Text. Under Show More: method POST, Request Body JSON, with a text field called <i>text</i> set to Shortcut Input.</li>
                <li><b>Get Dictionary Value</b>: the value for <i>message</i>.</li>
                <li><b>If</b> Dictionary Value has any value: <b>Show Notification</b> with Dictionary Value.</li>
              </ul>}
        </Step>
        <Step n={2} title="Run it once"><p>Choose Always Allow when your iPhone asks. You should get "Millim is connected ✓".</p><a class="btn full" href={`shortcuts://run-shortcut?name=${encodeURIComponent(NAME)}`}>Run it</a></Step>
        <Step n={3} title="Add two automations">
          <p>In Shortcuts, open Automation, tap +, then Message.</p>
          <ul>
            <li>Message Contains: <i>EGP</i>. Leave Sender empty.</li>
            <li>Choose Run Immediately, then Next.</li>
            <li>Choose <b>{NAME}</b>. If it asks for an input, choose Shortcut Input.</li>
          </ul>
          <p>Then make a second one for <i>جم</i>.</p>
          <p class="hint">Any message with these words is passed on, also from friends. Your Millim keeps only the bank's and drops the rest.</p>
        </Step>
      </ol>
    </>
  );
  return (
    <>
      {onIphone() ? steps : <><PairCode /><Fold title="Show the steps here">{steps}</Fold></>}
      {watch && <p class={`connect-state${seen ? ' ok' : ''}`} role="status"><span class="dot" aria-hidden="true" />{seen ? `Your iPhone reached Millim at ${seen.slice(11, 16)}.` : 'Waiting for your iPhone. This changes by itself when it works.'}</p>}
      {manage && <WidgetSteps />}
      {manage && link && <Fold title="Make a new link">
        <p class="hint">If someone else has seen your link. It can only deliver messages, not open your Millim. The old link stops at once, so put the new one in your shortcut.</p>
        <button type="button" class="btn full" onClick={() => (asking ? getLink(true) : setAsking(true))}>{asking ? 'Yes, stop the old link' : 'Make a new link'}</button>
        {err && <p class="error-line">{err}</p>}
      </Fold>}
    </>
  );
}

/** Before signing in on an iPhone: the Home Screen app keeps its own sign-in, so it's better to sign in there. */
export function AddHome({ signedIn, skip, onSkip }: { signedIn: boolean; skip: string; onSkip: () => void }) {
  const dots = Number(navigator.userAgent.match(/Version\/(\d+)/)?.[1]) >= 26; // Safari's Share is behind ••• since iOS 26
  return (
    <main class="signin"><div class="signin-box setup-box">
      <div class="brand"><b>Millim</b></div>
      <h1>Put Millim on your Home Screen</h1>
      <p class="subline">It opens like any other app{signedIn ? ', already signed in.' : '. You sign in there.'}</p>
      <ol class="taps">
        <li><span class="ic"><Share size={19} aria-hidden="true" /></span><span>{dots ? <>Tap <b>•••</b>, then <b>Share</b></> : <>Tap <b>Share</b></>}</span></li>
        <li><span class="ic"><SquarePlus size={19} aria-hidden="true" /></span><span>Choose <b>Add to Home Screen</b></span></li>
        <li><span class="ic"><Check size={19} aria-hidden="true" /></span><span>Tap <b>Add</b></span></li>
        <li><img src="/apple-touch-icon.png" alt="" width="40" height="40" /><span>Open <b>Millim</b> from there</span></li>
      </ol>
      <p class="hint">If it isn't in the list, scroll down. Leave Open as Web App on.</p>
      <button type="button" class="link sm" onClick={onSkip}>{skip}</button>
    </div></main>
  );
}

/** On a computer: a QR code that opens Millim on the iPhone, already signed in, at the shortcut steps. */
function PairCode() {
  const [code, setCode] = useState<{ code: string; until: number } | null>(null);
  const [state, setState] = useState<'open' | 'used' | 'old'>('open');
  const [err, setErr] = useState<string | null>(null);
  const make = () => { setErr(null); api<{ code: string; until: number }>('pair', { body: {} }).then(c => { setCode(c); setState('open'); }).catch(e => setErr(String((e as Error).message))); };
  useEffect(make, []);
  useEffect(() => {
    if (!code || state !== 'open') return;
    const t = setInterval(() => api<{ open: boolean }>('pair').then(p => { if (!p.open) setState(Date.now() < code.until - 5000 ? 'used' : 'old'); }).catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [code, state]);
  if (state === 'used') return <div class="pair done"><Tick /><p><b>Your iPhone is signed in.</b> Carry on there: it shows the next steps.</p><button type="button" class="link sm" onClick={make}>Show the code again</button></div>;
  return (
    <div class="pair">
      {err ? <p class="error-line">{err}</p> : state === 'old' ? <div class="qr old"><button type="button" class="btn" onClick={make}>New code</button></div> : <div class="qr">{code && <Qr text={`${location.origin}/#/pair/${code.code}`} />}</div>}
      <p><b>Continue on your iPhone.</b> Open the Camera and point it at this code.</p>
      <p class="hint">It signs your iPhone in, so don't share it. It works once, for 10 minutes.</p>
    </div>
  );
}
const Tick = () => <span class="ic round" style={{ '--h': 152 } as Record<string, number>}><Check size={22} aria-hidden="true" /></span>;

/** Always dark on white, also in dark mode: some cameras can't read it the other way round. */
function Qr({ text }: { text: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 3 });
  const path = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label="QR code to continue on your iPhone" shape-rendering="crispEdges"><path d={path} fill="#000" /></svg>;
}

/** The Home Screen widget, for whoever wants it: another app, the widget's code and the token. */
function WidgetSteps() {
  const [code, setCode] = useState('');
  const token = getToken() ?? '';
  useEffect(() => { fetch('/widget.js').then(r => (r.ok ? r.text() : '')).then(setCode).catch(() => {}); }, []);
  return (
    <Fold title="Add the widget (optional)">
      <p class="hint">It needs Scriptable, a free app from the App Store.</p>
      <div class="copy-list">
        {code && <CopyRow label="1. Widget code" value={code} show="Paste it into a new script" />}
        <CopyRow label="2. Token" value={token} show="Keep it private: it opens your Millim" />
      </div>
      <p class="hint">Name the script Millim. Copy the token, then run the script and choose Use copied token. Then add a Scriptable widget to your Home Screen and choose Millim.</p>
    </Fold>
  );
}
