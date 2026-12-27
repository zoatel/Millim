// Bank statement files: choosing PDFs, reading them on this device (pdf.js), and turning them into closed months.
// Shared by the first-time setup and the Statements screen. The Worker only stores the result.
import { useRef, useState } from 'preact/hooks';
import { Plus, X } from 'lucide-preact';
import { api } from './api.ts';
import { cur, monthName, shortDate, whole } from './format.ts';
import { config, idOf } from '../../src/config.ts';
import { layoutPage, toItems } from '../../src/statements/pdfLayout.ts';
import { readStatement, type Combined, type StatementFile } from '../../src/statements/read.ts';
import { addStatements, freeze, type FreezeResult, type StatementStore } from '../../src/close/freeze.ts';
import type { DebitTxn } from '../../src/statements/cibDebit.ts';
import type { CreditStatement } from '../../src/statements/cibCredit.ts';
import type { Sms, Anchor } from '../../src/ledger/build.ts';
import type { Rules } from '../../src/ledger/rules.ts';

export interface CloseInputs { coverage: Record<string, string>; startedAt?: string; rules: Rules; anchors: Anchor[]; sms: Sms[]; statements: Record<string, unknown>; policy?: { salary?: number; oneOffThreshold?: number } | null }
export interface Picked { id: number; file: File; state: 'reading' | 'locked' | 'done'; wrongPassword?: boolean; read?: StatementFile }

const PDFJS = '/vendor/pdfjs/pdf.min.mjs';
async function pdfText(file: File, password?: string): Promise<string> {
  const url = PDFJS; // a variable, so the bundler leaves this import to the browser
  const pdfjs = await import(/* @vite-ignore */ url);
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), ...(password ? { password } : {}) });
  try {
    const doc = await task.promise, pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) pages.push(layoutPage(toItems(await (await doc.getPage(p)).getTextContent())));
    return pages.join('\n');
  } finally { task.destroy(); }
}

async function open(p: Picked, password?: string): Promise<Picked> {
  try { return { ...p, state: 'done', wrongPassword: false, read: readStatement(p.file.name, await pdfText(p.file, password), { currency: cur() }) }; }
  catch (e) {
    if ((e as Error).name === 'PasswordException') return { ...p, state: 'locked', wrongPassword: !!password };
    return { ...p, state: 'done', read: { name: p.file.name, kind: 'unknown', months: [], lines: 0, problem: 'This file couldn\'t be opened. Check that it\'s a PDF and that it downloaded fully.' } };
  }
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

const FEW = 3;
let ids = 0;
/** One button, then the list of files with "Add more" at its end. Each file is read as soon as it's chosen, and checked against its own totals. */
export function StatementPicker({ picked, onChange, disabled, hint }: { picked: Picked[]; onChange: (f: (now: Picked[]) => Picked[]) => void; disabled?: boolean; hint?: string }) {
  const [password, setPassword] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const replace = (p: Picked) => onChange(now => now.map(x => (x.id === p.id ? p : x)));
  const choose = async (list: FileList | null) => {
    if (!list?.length) return;
    const fresh = Array.from(list).filter(f => !picked.some(p => p.file.name === f.name && p.file.size === f.size)).map((file): Picked => ({ id: ++ids, file, state: 'reading' }));
    if (input.current) input.current.value = ''; // so the same file can be chosen again after removing it
    onChange(now => [...now, ...fresh]);
    for (const p of fresh) replace(await open(p));
  };
  const locked = picked.filter(p => p.state === 'locked');
  // a year of files is a long list: the ones with a problem come first, and the rest stay behind "Show all"
  const [all, setAll] = useState(false);
  const read = picked.filter(p => p.state !== 'reading').length, busy = read < picked.length;
  const odd = (p: Picked) => p.state === 'locked' || !!p.read?.problem;
  const cut = !all && picked.length > FEW + 2, shown = cut ? [...picked.filter(odd), ...picked.filter(p => !odd(p)).slice(0, FEW)] : picked;
  const unlock = async (e: Event) => { e.preventDefault(); const pw = password; for (const p of locked) { replace({ ...p, state: 'reading' }); replace(await open(p, pw)); } setPassword(''); };
  const pdfs = <input ref={input} type="file" accept="application/pdf,.pdf" multiple onChange={e => choose((e.target as HTMLInputElement).files)} disabled={disabled} />;
  return (
    <>
      {!picked.length && <>{hint && <p class="choose-hint">{hint}</p>}<label class="btn primary choose">{pdfs}Choose PDFs</label></>}
      {picked.length > 0 && <ul class="files">
        {shown.map(p => {
          const r = p.read, bad = !!r?.problem;
          return (
            <li key={p.id} class={bad ? 'bad' : p.state === 'done' ? 'ok' : ''}>
              <span class="mark" aria-hidden="true">{p.state !== 'done' ? '…' : bad ? '✗' : '✓'}</span>
              <span class="tx-main"><span class="name">{p.file.name}</span>
                <span class="sub">{p.state === 'reading' ? 'Reading…' : p.state === 'locked' ? 'Needs its password' : bad ? r!.problem : `${r!.kind === 'debit' ? 'Account' : 'Credit card'}${r!.account ? ` ••${r!.account}` : ''} · ${shortSpan(r!.months)}`}</span></span>
              <button type="button" class="icon-btn" aria-label={`Remove ${p.file.name}`} disabled={disabled} onClick={() => onChange(now => now.filter(x => x.id !== p.id))}><X size={16} /></button>
            </li>
          );
        })}
        <li class="files-more">{busy ? <span role="status">{picked.length > 1 ? `Read ${read} of ${picked.length}…` : 'Reading…'}</span> : <>
          {shown.length < picked.length && <button type="button" class="link" onClick={() => setAll(true)}>Show all {picked.length}</button>}
          <label class="link choose">{pdfs}<Plus size={16} aria-hidden="true" />Add more</label></>}</li>
      </ul>}
      {locked.length > 0 && <form class="unlock" onSubmit={unlock}>
        <label class="field"><span>{locked.length > 1 ? `Password for ${locked.length} files` : 'Password for this file'}</span>
          <input class="control" type="password" autoComplete="off" value={password} onInput={e => setPassword((e.target as HTMLInputElement).value)} />
          <span class={locked.some(p => p.wrongPassword) ? 'error-line' : 'hint'}>{locked.some(p => p.wrongPassword) ? 'That password didn\'t open it. Try again.' : 'The one your bank gave you for its PDFs. It\'s used on this device only and never saved.'}</span></label>
        <div class="row-actions"><button class="btn" disabled={!password}>Open</button></div>
      </form>}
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

export function saveClose({ result, changed }: Plan) {
  const chunks: string[] = [];
  for (let i = 0; i < result.frozen.length || !chunks.length; i += 250) chunks.push(JSON.stringify(result.frozen.slice(i, i + 250)));
  return api<{ frozen: number; coverage: Record<string, string>; usualMonth: number }>('close/commit',
    { body: { frozenChunks: chunks, consumed: result.consumed, state: result.state, stats: result.stats, statements: changed } });
}

/** "Nov 30 for the account and Dec 9 for the card": only what's closed. */
export const closedText = (cov: Record<string, string>) => [[idOf('current'), 'the account'], [idOf('credit'), 'the card']].filter(([id]) => cov[id]).map(([id, name]) => `${shortDate(cov[id])} for ${name}`).join(' and ');
