// "Help improve Millim": a report of what couldn't be read here, made on this device with everything private taken out
// (src/report.ts). You read it, change it if you like, and send it yourself: nothing here sends it.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Check } from 'lucide-preact';
import { api, type People, type PlaceList } from './api.ts';
import { fileReport, report } from '../../src/report.ts';
import { storeFrom, type CloseInputs } from './statementFiles.tsx';
import { myVersion } from './update.tsx';
import { isPhone } from './format.ts';
import { Empty, ErrorLine, Sheet, Skeleton, toast } from './ui.tsx';

const ISSUES = 'https://github.com/zoatel/Millim/issues/new';
interface Made { text: string; shops: string; found: number; facts: [what: string, count: number][] }

async function make(file?: { problem: string; text: string }): Promise<Made> {
  const version = await myVersion();
  if (file) return { text: fileReport(version, file.problem, file.text), shops: '', found: 1, facts: [] };
  const [said, inputs, people, places, subs] = await Promise.all([api<{ messages: { text: string; loose?: boolean }[] }>('report'), api<CloseInputs>('close/inputs'), api<People>('people'), api<PlaceList>('places'),
    api<{ subscriptions: { source: string; hidden: boolean }[] }>('subscriptions')]);
  const store = storeFrom(inputs.statements), all = subs.subscriptions;
  return report({ version, messages: said.messages, kinds: inputs.sms.map(s => s.parsed.kind), debit: store.debit, cards: Object.keys(store.credit).length, rules: inputs.rules, policy: inputs.policy, anchors: inputs.anchors, people, places: places.places,
    subscriptions: { found: all.filter(s => s.source === 'found' && !s.hidden).length, added: all.filter(s => s.source !== 'found').length, hidden: all.filter(s => s.hidden).length } });
}

export function ReportSheet({ file, onClose }: { file?: { problem: string; text: string }; onClose: () => void }) {
  const [made, setMade] = useState<Made | null>(null), [text, setText] = useState(''), [shops, setShops] = useState(false), [editing, setEditing] = useState(false), [err, setErr] = useState<string | null>(null);
  const start = () => { setErr(null); make(file).then(m => { setMade(m); setText(m.text); }, e => setErr(String((e as Error).message))); };
  useEffect(start, []);
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { if (editing) { box.current!.focus({ preventScroll: true }); box.current!.setSelectionRange(0, 0); } }, [editing]);   // once: after that the cursor is yours
  const add = (on: boolean) => { setShops(on); setText(t => (on ? `${t.trimEnd()}\n${made!.shops}` : t.replace(`\n${made!.shops}`, ''))); };   // what you changed yourself stays
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast('Copied'); }
    catch { const el = document.querySelector('.report'); if (el) { if (el instanceof HTMLTextAreaElement) el.select(); else getSelection()?.selectAllChildren(el); } toast('Copy the text that is selected'); }
  };
  const canShare = isPhone() && !!navigator.share, send = () => navigator.share({ text }).catch(e => { if ((e as Error).name !== 'AbortError') copy(); });
  const ready = !!made?.found && !!text.trim();
  return (
    <Sheet title="Help improve Millim" onClose={onClose} footer={made && !made.found ? undefined : <><span class="grow" />
      {canShare ? <><button class="btn" disabled={!ready} onClick={copy}>Copy</button><button class="btn primary" disabled={!ready} onClick={send}>Send…</button></>
        : <><button class="btn" onClick={onClose}>Cancel</button><button class="btn primary" disabled={!ready} onClick={copy}>Copy</button></>}</>}>
      {err ? <ErrorLine error={err} retry={start} /> : !made ? <Skeleton h={300} /> : !made.found ? <Empty icon={<Check size={26} aria-hidden="true" />} hue={152} title="Nothing to report">Millim understood everything here.</Empty> : <>
        <p class="intro">{file ? 'How this file is laid out, so that Millim can learn to read it.' : "What Millim couldn't read here, and what you changed."} Names, numbers and amounts are taken out.</p>
        {made.facts.length > 0 && <dl class="kv facts">{made.facts.map(([what, n]) => <div key={what}><dt>{what}</dt><dd class="num">{n}</dd></div>)}</dl>}
        <div class="field"><span class="with-action">Read it before you send it{!editing && <button class="link" onClick={() => setEditing(true)}>Edit</button>}</span>
          {editing ? <textarea class="control report" aria-label="The report" rows={11} spellcheck={false} wrap={file ? 'off' : 'soft'} value={text} ref={box} onInput={e => setText((e.target as HTMLTextAreaElement).value)} />
            : <pre class={`report${file ? ' wide' : ''}`} tabIndex={0} aria-label="The report">{text}</pre>}</div>
        {made.shops && <label class="switch-row"><span>Add the shops I sorted<span class="sub">Their names can show where you live</span></span>
          <input type="checkbox" role="switch" checked={shops} onChange={e => add((e.target as HTMLInputElement).checked)} /></label>}
        <p class="hint">Millim never sends it by itself. Send it to whoever gave you Millim, or paste it in <a class="link sm" href={ISSUES} target="_blank" rel="noreferrer">a new issue on GitHub</a>, where everyone can read it.</p>
      </>}
    </Sheet>
  );
}
