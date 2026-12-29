// A copy of your data: one file with everything in Millim, to keep somewhere else, and putting one back.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './api.ts';
import { pieces, PARTS, readCopy, writeCopy, type Copy, type CopyInfo, type Part } from '../../src/backup.ts';
import { cairoToday, MON, shortDate, time, whole } from './format.ts';
import { ask, ErrorLine, Sheet, toast } from './ui.tsx';

interface CopyStatus { format: number; now: string; counts: Record<Part, number>; stamp: string; last: string | null }
const total = (c: Record<Part, number>) => PARTS.reduce((t, p) => t + c[p], 0);
const daysOf = (i: CopyInfo) => (i.months.length ? `${short(i.months[0])}${i.months.length > 1 ? ` to ${short(i.months.at(-1)!)}` : ''}` : '');
const short = (ym: string) => `${MON[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
const dated = (d: string) => (d.slice(0, 4) === cairoToday().slice(0, 4) ? shortDate(d) : `${shortDate(d)}, ${d.slice(0, 4)}`);
const count = (n: number, one: string, many = `${one}s`) => `${whole(n)} ${n === 1 ? one : many}`;

/** Every row, a page at a time. If something changed meanwhile (a new message, a closed month), it's done again. */
async function makeCopy(progress: (share: number) => void): Promise<File> {
  for (let go = 0; go < 4; go++) {
    const before = await api<CopyStatus>('copy'), all = Math.max(1, total(before.counts)), got: Record<Part, unknown[]> = { sms: [], entries: [], kv: [] };
    let n = 0;
    for (const part of PARTS) for (let after: string | null = ''; after !== null;) {
      const page: { rows: unknown[]; next: string | null } = await api(`copy/rows?part=${part}&after=${encodeURIComponent(after)}`);
      got[part].push(...page.rows); after = page.next;
      progress(Math.min(1, (n += page.rows.length) / all));
    }
    if ((await api<CopyStatus>('copy')).stamp !== before.stamp) continue;
    const text = writeCopy({ made: before.now, ...(got as Pick<Copy, Part>) });
    readCopy(text);   // the same check a restore does: a copy that couldn't be put back is no copy
    return new File([text], `millim-${before.now.slice(0, 10)}.json`, { type: 'application/json' });
  }
  throw new Error('Your data kept changing while it was being copied. Try again in a minute.');
}

/** The iPhone's share sheet ("Save to Files"), or a download on a computer. False: closed without saving. */
async function keep(file: File): Promise<boolean> {
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if ((e as Error).name === 'AbortError') return false; }
  }
  const a = document.createElement('a'), url = URL.createObjectURL(file);
  a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export function DownloadSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [share, setShare] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const open = useRef(true);
  // made as soon as the sheet opens: the iPhone only shows its share sheet right after a tap
  const make = () => { setErr(null); setShare(0); makeCopy(x => open.current && setShare(x)).then(f => open.current && setFile(f), e => open.current && setErr(String(e.message))); };
  useEffect(() => { make(); return () => { open.current = false; }; }, []);
  const save = async () => { if (file && await keep(file)) { await api('copy/done', { body: {} }).catch(() => {}); onSaved(); } };
  return (
    <Sheet title="Download a copy" onClose={onClose} footer={<><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={!file} onClick={save}>{file ? `Save the file, ${file.size < 1e6 ? `${Math.max(1, Math.round(file.size / 1e3))} KB` : `${(file.size / 1e6).toFixed(1)} MB`}` : 'Getting it ready…'}</button></>}>
      <p>Your messages, history, places, people and settings, in one file. You can restore it here or in a new Millim.</p>
      {err ? <ErrorLine error={err} retry={make} /> : <span class="bar" role="progressbar" aria-label="Getting the copy ready" aria-valuenow={Math.round((file ? 1 : share) * 100)}><i style={{ width: `${(file ? 1 : share) * 100}%` }} /></span>}
      <p class="hint">Keep it private: anyone who opens it can read your bank messages. It doesn't hold your password.</p>
    </Sheet>
  );
}

/** Choose a file, see what's in it, put it back. Shared by Settings and the first setup. */
export function useRestore(onDone: (info: CopyInfo) => void) {
  const [read, setRead] = useState<{ copy: Copy; info: CopyInfo } | null>(null);
  const [share, setShare] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const choose = async (e: Event) => {
    const input = e.target as HTMLInputElement, f = input.files?.[0];
    if (!f) return;
    setErr(null); setRead(null);
    try { setRead(readCopy(await f.text())); } catch (x) { setErr(String((x as Error).message)); }
    input.value = '';
  };
  const restore = async () => {
    if (!read) return;
    const { copy, info } = read;
    setErr(null); setShare(0);
    try {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
      const todo = PARTS.flatMap(part => pieces(copy[part]).map((rows, n) => ({ id, part, n, rows })));
      for (const [i, body] of todo.entries()) { await api('restore', { body }); setShare((i + 1) / (todo.length + 1)); }
      await api('restore/commit', { body: { id, counts: { sms: copy.sms.length, entries: copy.entries.length, kv: copy.kv.length }, lastMessage: info.lastMessage } });
      onDone(info);
    } catch (x) { setErr(String((x as Error).message)); setShare(null); }
  };
  return { info: read?.info, share, err, choose, restore, clear: () => { setRead(null); setErr(null); } };
}
export const CopyFacts = ({ info }: { info: CopyInfo }) => (
  <div class="tied"><span class="tx-main"><span class="name">{info.made ? `Copy from ${dated(info.made)}${time(info.made) && `, ${time(info.made)}`}` : 'A Millim copy'}</span>
    <span class="sub wrap">{[info.months.length ? `History ${daysOf(info)}` : '', count(info.messages, 'bank message')].filter(Boolean).join(' · ')}</span></span></div>
);
export const ChooseCopy = ({ words, link, busy, onChange }: { words: string; link?: boolean; busy?: boolean; onChange: (e: Event) => void }) => (
  <label class={link ? 'link sm choose' : 'btn full choose'}><input type="file" accept=".json,application/json" disabled={busy} onChange={onChange} />{words}</label>
);

export function RestoreSheet({ onClose, onDownload }: { onClose: () => void; onDownload: () => void }) {
  const r = useRestore(() => { for (const k of ['millim.last', 'millim.config']) localStorage.removeItem(k); sessionStorage.setItem('millim.say', 'Your copy is restored'); location.hash = '#/'; location.reload(); });
  const busy = r.share !== null;
  const go = async () => { if (await ask({ title: 'Replace everything here?', text: 'Your history, places, people and settings go back to how they were in this copy. Newer bank messages stay.', yes: 'Replace', danger: true })) r.restore(); };
  return (
    <Sheet title="Restore a copy" onClose={() => { if (!busy) onClose(); }} footer={r.info ? <><span class="grow" /><button class="btn" disabled={busy} onClick={onClose}>Cancel</button><button class="btn primary" disabled={busy} onClick={go}>{busy ? 'Restoring…' : 'Restore'}</button></> : undefined}>
      {r.info ? <CopyFacts info={r.info} /> : <p>Choose a file you downloaded from Millim. You'll see what's in it first.</p>}
      {busy ? <span class="bar" role="progressbar" aria-label="Restoring" aria-valuenow={Math.round(r.share! * 100)}><i style={{ width: `${r.share! * 100}%` }} /></span> : <ChooseCopy words={r.info ? 'Choose another file' : 'Choose the file'} onChange={r.choose} />}
      {r.err && <p class="error-line" role="alert">{r.err}</p>}
      {r.info && !busy && <p class="hint">To be able to go back, <button class="link sm" onClick={onDownload}>download what's here now</button> first.</p>}
    </Sheet>
  );
}
/** After a restore the app starts again: this says it worked. */
export function sayAfterReload() { const words = sessionStorage.getItem('millim.say'); if (words) { sessionStorage.removeItem('millim.say'); setTimeout(() => toast(words), 600); } }
