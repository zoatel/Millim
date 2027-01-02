// One payment's sheet: what it is, its category and name, and the few rare things under More. The same from every screen.
import { useState } from 'preact/hooks';
import { boughtBy } from '../../src/assets/holdings.ts';
import { idOf, owedBy } from '../../src/config.ts';
import { api, type People } from './api.ts';
import { about, canBeAll, choicesFor, clock, isAll, isAsked, isForeign, refresh, saveChange, sayWithUndo, useBefore, type Entry } from './change.ts';
import { accountLabel, cairoToday, dayLabel, money } from './format.ts';
import { go } from './nav.ts';
import { Amount, CatField, Fold, Sheet, Tile, useApi } from './ui.tsx';
import { EditGroup } from './screens/Groups.tsx';
import { ReviewItem } from './screens/Review.tsx';
import { EditSub } from './screens/Subscriptions.tsx';

export function EditEntry({ entry: e, fee = 0, onClose }: { entry: Entry; fee?: number; onClose: () => void }) {
  const [then, setThen] = useState<'track' | 'group' | null>(null);
  if (then === 'track') return <EditSub sub={null} from={e} onClose={onClose} onSaved={() => { onClose(); go('/subscriptions'); }} />;
  if (then === 'group') return <EditGroup id={e.group!} onClose={onClose} />;
  if (e.id.startsWith('inst-')) return <InstallmentEntry entry={e} onClose={onClose} />;
  if (isAsked(e) && e.category === 'Sent via InstaPay') return <AskWho entry={e} onClose={onClose} />;
  return <EditPayment entry={e} fee={fee} onClose={onClose} onTrack={() => setThen('track')} onGroup={() => setThen('group')} />;
}

/** A transfer Millim asks about: the same question as in Review. */
function AskWho({ entry: e, onClose }: { entry: Entry; onClose: () => void }) {
  const people = useApi<People>('people');
  return <Sheet title="Transaction" onClose={onClose}><ReviewItem entry={e} people={people.data?.people ?? (people.error ? [] : undefined)} onSaved={undo => { onClose(); refresh(e.date); sayWithUndo('Saved', undo, () => refresh(e.date)); }} /></Sheet>;
}

/** One installment of a purchase that's counted month by month: it's changed where the installments are. */
function InstallmentEntry({ entry: e, onClose }: { entry: Entry; onClose: () => void }) {
  return (
    <Sheet title="Installment" onClose={onClose}>
      <div class="entry-top">
        <Tile category={e.category} lg />
        <Amount value={e.amount} type={e.type} big />
        <p class="name">{e.merchant}</p>
        <p class="sub">{e.note} · {dayLabel(e.date.slice(0, 10), cairoToday())}</p>
      </div>
      <button class="btn full" onClick={() => { onClose(); go('/card'); }}>See your installments</button>
    </Sheet>
  );
}

/**
 * Change an entry: its category, its name, or whether it's a one-off. For a place, name and category apply to every
 * transaction from it (a place rule), unless you say otherwise; the rest is about this entry only.
 */
function EditPayment({ entry: e, fee, onClose, onTrack, onGroup }: { entry: Entry; fee: number; onClose: () => void; onTrack: () => void; onGroup: () => void }) {
  const counted = e.type !== 'transfer' && !e.group;   // the category of a transfer changes nothing, and a group has its own
  const [category, setCategory] = useState(e.category === 'Uncategorized' ? '' : e.category);
  const [label, setLabel] = useState(e.merchant);
  const [said, setSaid] = useState<boolean | null>(null);
  const [oneOff, setOneOff] = useState(!!e.oneOff);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const to = category || e.category, named = to !== e.category || label.trim() !== e.merchant, changed = named || oneOff !== !!e.oneOff;
  const all = isAll(e, to, said), before = useBefore(named && all);

  const run = async (save: () => Promise<(() => Promise<unknown>) | undefined>, words: string) => {
    setBusy(true); setErr(null);
    try { const undo = await save(); onClose(); refresh(e.date); sayWithUndo(words, undo, () => refresh(e.date)); }
    catch (x) { setErr(String((x as Error).message)); setBusy(false); }
  };
  const save = () => run(() => saveChange(e, { category: to, label, oneOff, all }, before.current), 'Saved');
  const undoAll = () => run(async () => { await api('review', { body: { date: e.date, amount: Math.abs(e.amount), remove: true } }); return undefined; }, 'Back to how it was');
  const canTrack = e.type === 'expense' && !e.group && e.amount > 0 && !isForeign(e), canSplit = canTrack && e.account === idOf('credit') && e.amount >= 300 && !['fee', 'inferred'].includes(e.source) && e.category !== 'Bank Fees';
  const note = about(e), bought = boughtBy(e.group);

  return (
    <Sheet title="Transaction" onClose={onClose} footer={changed ? <>
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" onClick={save} disabled={busy || !label.trim()}>{busy ? 'Saving…' : 'Save'}</button>
    </> : isAsked(e) && category ? <><span class="grow" /><button class="btn primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : "It's right"}</button></> : undefined}>
      <div class="entry-top">
        <Tile category={to} lg />
        <Amount value={e.amount} type={e.type} big />
        <p class="name"><bdi>{e.merchant}</bdi></p>
        <p class="sub">{dayLabel(e.date.slice(0, 10), cairoToday())}{clock(e) && `, ${clock(e)}`} · {accountLabel(e.account)}</p>
        {fee !== 0 && <p class="sub">Plus a <span class="num">{money(fee)}</span> bank fee</p>}
        {(isAsked(e) || isForeign(e)) && note && <p class="sub">{note}</p>}
        {e.type === 'transfer' && !e.group && <p class="sub">{e.category === 'Transfer' ? 'Money moved, not spent' : `${e.category}: it isn't counted as spending`}</p>}
      </div>
      {counted && <CatField label="Category" value={category} options={choicesFor(e)} onChange={setCategory} />}
      {to === 'Household' && e.category !== 'Household' && <p class="hint">Leaves your spending, and is added to what's {owedBy()}.</p>}
      <label class="field"><span>Name</span><input class="control" value={label} dir="auto" onInput={x => setLabel((x.target as HTMLInputElement).value)} /></label>
      {named && canBeAll(e, to) && (
        <label class="switch-row"><span><b>Every transaction from <bdi>{e.merchant}</bdi></b><span class="sub">{all ? 'Past and future ones change too.' : 'Only this one changes.'}</span></span>
          <input type="checkbox" role="switch" checked={all} onChange={x => setSaid((x.target as HTMLInputElement).checked)} /></label>
      )}
      {counted && e.type === 'expense' && (
        <label class="switch-row"><span><b>One-off</b><span class="sub">Leave it out of your usual month</span></span>
          <input type="checkbox" role="switch" checked={oneOff} onChange={x => setOneOff((x.target as HTMLInputElement).checked)} /></label>
      )}
      {e.group && (
        <div class="tied">
          {bought ? <span class="tx-main"><span class="name">In your investments: <bdi>{e.groupName}</bdi></span><span class="sub">Not counted as spending</span></span>
            : <span class="tx-main"><span class="name">Part of "<bdi>{e.groupName}</bdi>"</span><span class="sub">{e.type === 'transfer' ? 'Not spent' : 'A one-off'}: kept out of the month's spending</span></span>}
          {bought ? <button class="btn sm" onClick={() => { onClose(); go(`/investments/${encodeURIComponent(bought)}`); }}>Open</button> : <button class="btn sm" onClick={onGroup}>Edit group</button>}
        </div>
      )}
      {(e.counterparty || (note && !isAsked(e)) || canTrack || e.fixBase) && <Fold title="More">
        {e.counterparty && <p class="sub wrap">Bank name: <bdi>{e.counterparty}</bdi></p>}
        {note && !isAsked(e) && !isForeign(e) && <p class="sub wrap">{note}</p>}
        {canTrack && <button class="btn full" onClick={onTrack}>Track it as a subscription</button>}
        {canSplit && <button class="btn full" onClick={() => { onClose(); go(`/card/${encodeURIComponent(`${e.date}|${e.amount}`)}`); }}>Paid in installments</button>}
        {e.fixBase && <button class="btn full" onClick={undoAll} disabled={busy}>Undo my changes to it</button>}
      </Fold>}
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}
