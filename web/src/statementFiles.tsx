// Bank statement files: choosing PDFs, reading them on this device (pdf.js), and turning them into closed months.
// Shared by the first-time setup and the Statements screen. The Worker only stores the result.
import { useRef, useState } from 'preact/hooks';
import { Lock, Plus, X } from 'lucide-preact';
import { api, type ApiError } from './api.ts';
import { cur, monthName, shortDate, whole } from './format.ts';
import { ReportSheet } from './report.tsx';
import { config, idOf } from '../../src/config.ts';
import { layoutPage, toItems } from '../../src/statements/pdfLayout.ts';
import { listOf, readStatement, type Combined, type StatementFile } from '../../src/statements/read.ts';
import { addStatements, freeze, type FreezeResult, type StatementStore } from '../../src/close/freeze.ts';
import type { DebitTxn } from '../../src/statements/cibDebit.ts';
import type { CreditStatement } from '../../src/statements/cibCredit.ts';
import type { Sms, Anchor } from '../../src/ledger/build.ts';
import type { Rules } from '../../src/ledger/rules.ts';
import type { LiveState } from '../../src/live/compute.ts';

export interface CloseInputs { coverage: Record<string, string>; startedAt?: string; rules: Rules; anchors: Anchor[]; sms: Sms[]; statements: Record<string, unknown>; policy?: LiveState['policy'] | null }
/** `file` is gone after a reload in the middle of the setup: what was read from it is kept (Setup.tsx). */
export interface Picked { id: number; name: string; size: number; file?: File; state: 'reading' | 'locked' | 'done'; wrongPassword?: boolean; read?: StatementFile }

const PDFJS = '/vendor/pdfjs/pdf.min.mjs', AGAIN = 'Download it again from CIB Online Banking, as a PDF.';
/** Why a file can't be opened, in a sentence that says what to do. */
class Unreadable extends Error {}
const orElse = <T,>(work: Promise<T>, why: string) => work.catch(() => { throw new Unreadable(why); });

// The reader is big, so it's fetched while the files are being chosen, and one worker reads them all.
interface Reader { getDocument: (o: object) => any; PDFWorker: new () => any; GlobalWorkerOptions: { workerSrc: string } }
let reader: Promise<{ pdfjs: Reader; worker: any }> | null = null;
const loadReader = () => (reader ??= (async () => {
  const url = PDFJS; // a variable, so the bundler leaves this import to the browser
  const pdfjs = await import(/* @vite-ignore */ url) as Reader;
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  return { pdfjs, worker: new pdfjs.PDFWorker() };
})().catch(e => { reader = null; throw e; }));

type Pages = (at: number, of: number) => void;
async function pdfText(file: File, password?: string, onPage?: Pages): Promise<string> {
  const data = new Uint8Array(await orElse(file.arrayBuffer(), 'This file couldn\'t be opened. If it\'s still downloading, wait for it to finish, then remove it here and add it again.'));
  if (!data.length) throw new Unreadable(`This file is empty. ${AGAIN}`);
  if (!new TextDecoder('latin1').decode(data.subarray(0, 1024)).includes('%PDF')) throw new Unreadable(`This isn't a PDF. ${AGAIN}`);
  const { pdfjs, worker } = await orElse(loadReader(), 'The part that reads PDFs didn\'t load. Check your connection, then remove this file and add it again.');
  const task = pdfjs.getDocument({ data, worker, ...(password ? { password } : {}) });
  let slow: ReturnType<typeof setTimeout> | undefined;
  try {
    // an old browser can leave the reader waiting for ever, without an error
    const doc = await Promise.race([task.promise, new Promise<never>((_, no) => { slow = setTimeout(() => { reader = null; worker.destroy(); no(new Unreadable('This is taking too long, so it was stopped. Update your phone or browser, or do this on a computer.')); }, 45_000); })]);
    clearTimeout(slow);
    const pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      pages.push(layoutPage(toItems(await page.getTextContent(), page.getViewport({ scale: 1 }).transform)));
      page.cleanup(); onPage?.(p, doc.numPages);
    }
    return pages.join('\f');
  } finally { clearTimeout(slow); task.destroy(); }
}

const refused = new Map<number, string>();   // the text of files that weren't used, until the app is closed: for a report, if you want to send one
async function open(p: Picked, password?: string, onPage?: Pages): Promise<Picked> {
  try {
    const text = await pdfText(p.file!, password, onPage), read = readStatement(p.name, text, { currency: cur() });
    if ((read.problem || read.left) && text.trim().length > 200) refused.set(p.id, text);
    return { ...p, state: 'done', wrongPassword: false, read };
  }
  catch (e) {
    if ((e as Error).name === 'PasswordException') return { ...p, state: 'locked', wrongPassword: !!password };
    return { ...p, state: 'done', read: { name: p.name, kind: 'unknown', months: [], lines: 0, problem: e instanceof Unreadable ? e.message : `This PDF couldn't be read. It may be damaged. ${AGAIN}` } };
  }
}

/** "Account ••2222 and credit card ••3333": a file can hold both. */
function whatIsIt(r: StatementFile): string {
  const last = (xs: (string | undefined)[]) => { const all = [...new Set(xs.flatMap(x => (x ? [`••${x.slice(-4)}`] : [])))]; return all.length ? ` ${listOf(all)}` : ''; };
  const text = listOf([...(r.periods ? [`account${last(r.periods.map(p => p.info?.account))}`] : []), ...(r.credit ? [`credit card${last(r.credit.map(s => s.card))}`] : [])]);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "January – October 2026", or the months one by one when some are missing. */
export function monthSpan(months: string[]): string {
  const m = [...months].sort(), a = m[0], b = m.at(-1);
  if (!a || !b) return '';
  if (a === b) return monthName(a);
  return a.slice(0, 4) === b.slice(0, 4) ? `${monthName(a).split(' ')[0]} – ${monthName(b)}` : `${monthName(a)} – ${monthName(b)}`;
}

// "Jan – Nov 2026"; both years only when they differ
export const shortSpan = (months: string[]) => { const m = [...months].sort(); const a = monthName(m[0]).split(' '), b = monthName(m.at(-1)!).split(' '); const s = (x: string[]) => x[0].slice(0, 3); return m[0] === m.at(-1) ? a.join(' ') : a[1] === b[1] ? `${s(a)} – ${s(b)} ${b[1]}` : `${s(a)} ${a[1]} – ${s(b)} ${b[1]}`; };

const FEW = 3, WRAP = { whiteSpace: 'normal' };
let ids = 0;
/** One button, then the list of files with "Add more" at its end. Each file is read as soon as it's chosen, and checked against its own totals. */
export function StatementPicker({ picked, onChange, disabled, hint }: { picked: Picked[]; onChange: (f: (now: Picked[]) => Picked[]) => void; disabled?: boolean; hint?: string }) {
  const [password, setPassword] = useState(''), opened = useRef(''); // the password that worked, for the files added after it
  const [long, setLong] = useState<{ id: number; at: number; of: number } | null>(null); // where a long file is
  const input = useRef<HTMLInputElement>(null);
  const replace = (p: Picked) => onChange(now => now.map(x => (x.id === p.id ? p : x)));
  const pages = (id: number): Pages => (at, of) => { if (of > 20 && (at % 10 === 0 || at === of)) setLong({ id, at, of }); };
  const choose = async (list: FileList | null) => {
    if (!list?.length) return;
    const fresh = Array.from(list).filter(f => !picked.some(p => p.name === f.name && p.size === f.size)).map((file): Picked => ({ id: ++ids, name: file.name, size: file.size, file, state: 'reading' }));
    if (input.current) input.current.value = ''; // so the same file can be chosen again after removing it
    onChange(now => [...now, ...fresh]);
    for (const p of fresh) {
      let done = await open(p, undefined, pages(p.id));
      if (done.state === 'locked' && opened.current) { const again = await open(p, opened.current, pages(p.id)); if (again.state === 'done') done = again; }
      replace(done);
    }
  };
  const locked = picked.filter(p => p.state === 'locked');
  // a year of files is a long list: the ones with a problem come first, and the rest stay behind "Show all"
  const [all, setAll] = useState(false), [report, setReport] = useState<Picked | null>(null);
  const read = picked.filter(p => p.state !== 'reading').length, busy = read < picked.length;
  const odd = (p: Picked) => p.state === 'locked' || !!p.read?.problem || !!p.read?.left;
  const cut = !all && picked.length > FEW + 2, shown = cut ? [...picked.filter(odd), ...picked.filter(p => !odd(p)).slice(0, FEW)] : picked;
  const field = useRef<HTMLInputElement>(null);
  const unlock = async (e: Event) => { e.preventDefault(); const pw = password; setPassword(''); for (const p of locked) { replace({ ...p, state: 'reading' }); const done = await open(p, pw, pages(p.id)); if (done.state === 'done') opened.current = pw; replace(done); } setTimeout(() => field.current?.focus()); /* still there: that password was wrong */ };
  const pdfs = <input ref={input} type="file" accept="application/pdf,.pdf" multiple onClick={() => { loadReader().catch(() => {}); }} onChange={e => choose((e.target as HTMLInputElement).files)} disabled={disabled} />;
  return (
    <>
      {!picked.length && <>{hint && <p class="choose-hint">{hint}</p>}<label class="btn primary choose">{pdfs}Choose PDFs</label></>}
      {locked.length > 0 && <form class="unlock" onSubmit={unlock}>
        <label class="field"><span>{locked.length > 1 ? `Password for ${locked.length} files` : `Password for ${locked[0].name}`}</span>
          <input ref={field} class="control" type="password" autoComplete="off" value={password} onInput={e => setPassword((e.target as HTMLInputElement).value)} />
          {locked.some(p => p.wrongPassword) ? <span class="error-line" role="alert">{locked.length > 1 ? "That password didn't open these. Try again." : "That password didn't open it. Try again."}</span>
            : <span class="hint">The one your bank gave you for its PDFs. It's used on this device only and never saved.</span>}</label>
        <div class="row-actions"><button class="btn" disabled={!password}>Open</button></div>
      </form>}
      {picked.length > 0 && <ul class="files">
        {shown.map(p => {
          const r = p.read, bad = !!r?.problem;
          return (
            <li key={p.id} class={bad ? 'bad' : p.state === 'done' ? 'ok' : ''}>
              <span class="mark" aria-hidden="true">{p.state === 'locked' ? <Lock size={14} /> : p.state === 'reading' ? '…' : bad ? '✗' : '✓'}</span>
              <span class="tx-main"><span class="name">{p.name}</span>
                <span class="sub" style={r?.periods && r.credit ? WRAP : undefined}>{p.state === 'reading' ? (long?.id === p.id ? `Reading… page ${long.at} of ${long.of}` : 'Reading…') : p.state === 'locked' ? 'Needs its password' : bad ? r!.problem : `${whatIsIt(r!)} · ${shortSpan(r!.months)}`}</span>{r?.left && <span class="sub warn-ink" style={WRAP}>{r.left}</span>}
                {refused.has(p.id) && <button type="button" class="link sm" onClick={() => setReport(p)}>Help Millim read this</button>}</span>
              <button type="button" class="icon-btn" aria-label={`Remove ${p.name}`} disabled={disabled} onClick={() => onChange(now => now.filter(x => x.id !== p.id))}><X size={16} /></button>
            </li>
          );
        })}
        <li class="files-more">{busy ? <span role="status">{picked.length > 1 ? `Read ${read} of ${picked.length}…` : 'Reading…'}</span> : <>
          {shown.length < picked.length && <button type="button" class="link" onClick={() => setAll(true)}>Show all {picked.length}</button>}
          <label class="link choose">{pdfs}<Plus size={16} aria-hidden="true" />Add more</label></>}</li>
      </ul>}
      {report && <ReportSheet file={{ problem: report.read?.problem ?? report.read?.left ?? '', text: refused.get(report.id)! }} onClose={() => setReport(null)} />}
    </>
  );
}

export const readFiles = (picked: Picked[]) => picked.flatMap(p => (p.read ? [p.read] : []));

export function storeFrom(raw: Record<string, unknown>): StatementStore {
  const store: StatementStore = { debit: {}, credit: {} };
  for (const [k, v] of Object.entries(raw)) {
    const [, kind, month] = k.split(':');
    if (kind === 'debit') store.debit[month] = v as DebitTxn[]; else if (kind === 'credit') store.credit[month] = v as CreditStatement;
  }
  return store;
}

export interface Plan { result: FreezeResult; changed: Record<string, string> }
/** What the months will look like with these statements added. Nothing is saved yet. */
export function planClose(inputs: CloseInputs, add: Pick<Combined, 'debit' | 'credit'>): Plan {
  const store = addStatements(storeFrom(inputs.statements), { months: add.debit, credit: add.credit });
  return { result: freeze({ sms: inputs.sms, statements: store, rules: inputs.rules, anchors: inputs.anchors, policy: inputs.policy ?? undefined }),
    changed: Object.fromEntries([...Object.entries(add.debit).map(([m, l]) => [`stmt:debit:${m}`, JSON.stringify(l)]), ...add.credit.map(s => [`stmt:credit:${s.month}`, JSON.stringify(s)])]) };
}

type Saved = { frozen: number; coverage: Record<string, string>; usualMonth: number };
function send({ result, changed }: Plan) {
  const chunks: string[] = [];
  for (let i = 0; i < result.frozen.length || !chunks.length; i += 250) chunks.push(JSON.stringify(result.frozen.slice(i, i + 250)));
  return api<Saved>('close/commit', { body: { frozenChunks: chunks, consumed: result.consumed, state: result.state, stats: result.stats, statements: changed } });
}
/** Save the closed months. If something else was saved while they were being worked out, `again` does it on top of that, once. */
export async function saveClose(plan: Plan, again: (now: CloseInputs) => Plan): Promise<Saved> {
  try { return await send(plan); }
  catch (e) { if ((e as ApiError).status !== 409) throw e; }
  return send(again(await api<CloseInputs>('close/inputs')));
}

/** "Nov 30 for the account and Dec 9 for the card": only what's closed. */
export const closedText = (cov: Record<string, string>) => [[idOf('current'), 'the account'], [idOf('credit'), 'the card']].filter(([id]) => cov[id]).map(([id, name]) => `${shortDate(cov[id])} for ${name}`).join(' and ');
