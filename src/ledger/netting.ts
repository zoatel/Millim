/**
 * Money back and forth with the same person (friends splitting bills, family) is netted per
 * person per month: only the difference counts. 400 sent + 300 received in October → 100 spent.
 */
import type { Entry } from './build.ts';
import { nameLetters, undoFix } from './rules.ts';

const SENT = new Set(['Sent via InstaPay', 'Family']);
const GOT = new Set(['Received via InstaPay', 'Family']);
const key = (e: Entry) => `${nameLetters(e.merchant)}|${e.date.slice(0, 7)}`;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function netPeople(entries: Entry[], oneOffs?: Set<string>): number {
  const groups = new Map<string, Entry[]>();
  for (const e of entries) {
    const sent = e.type === 'expense' && SENT.has(e.category) && e.amount > 0;
    const got = e.type === 'income' && GOT.has(e.category);
    if ((!sent && !got) || e.group) continue;                                 // what you grouped stays in its group
    if (/^instapay( transfer)?$/i.test(e.merchant)) continue; // SMS without a name: can't tell who
    groups.set(key(e), [...(groups.get(key(e)) ?? []), e]);
  }

  let n = 0;
  for (const list of groups.values()) {
    const out = list.filter(e => e.type === 'expense'), back = list.filter(e => e.type === 'income');
    if (!out.length || !back.length) continue;
    const sent = out.reduce((t, e) => t + e.amount, 0), got = back.reduce((t, e) => t + e.amount, 0);
    const net = r2(sent - got);
    // the last one, without what only it had (a fix you made, the name it had before)
    const { fixBase: fix, baseName: _n, baseCategory: _c, oneOff: _o, ...last } = list.reduce((a, b) => (a.date > b.date ? a : b)), oneOff = net > 0 && out.some(e => e.oneOff);
    if (fix && fix.merchant !== last.merchant) delete last.counterparty;   // a name you wrote yourself stays
    const sentCategory = out[0].category, gotCategory = back[0].category; // before relabelling below
    for (const e of list) Object.assign(e, { type: 'transfer', category: 'Settled with people', note: [e.note, 'netted'].filter(Boolean).join('; ') });
    if (Math.abs(net) >= 0.01) entries.push({
      ...last, id: `net-${last.id}`, source: 'derived', needsReview: out.some(e => e.needsReview) && net > 0,
      type: net > 0 ? 'expense' : 'income', amount: Math.abs(net), direction: net > 0 ? 'out' : 'in',
      category: net > 0 ? sentCategory : gotCategory, ...(oneOff ? { oneOff } : {}),
      note: `net for ${last.date.slice(0, 7)}: sent ${r2(sent)}, received ${r2(got)}`,
    });
    n++;
  }
  if (oneOffs?.size) for (const e of entries) if (oneOffs.has(e.id) && e.type === 'expense') e.oneOff ??= true;
  return n;
}

/**
 * A closed month is stored already netted. Back to what was sent and received, so that a change to one of them (someone is
 * a friend now, "that one was for charity") counts there too. When one of the payments can't be told any more, the pair
 * stays. Says which lines were one-offs (known when the month was closed), for `netPeople` to keep.
 */
export function undoNetting(entries: Entry[]): Set<string> {
  const pairs = new Map<string, Entry[]>(), lines = new Map<string, Entry>(), oneOffs = new Set<string>(), gone = new Set<Entry>();
  for (const e of entries) {
    if (e.category === 'Settled with people') pairs.set(key(e), [...(pairs.get(key(e)) ?? []), e]);
    else if (e.source === 'derived' && e.note?.startsWith('net for ')) lines.set(key({ ...e, merchant: e.fixBase?.merchant ?? e.merchant }), e);
  }
  for (const [k, list] of pairs) {
    if (!list.every(e => e.counterparty && e.direction)) continue;
    const net = r2(list.reduce((t, e) => t + (e.direction === 'out' ? e.amount : -e.amount), 0)), line = lines.get(k);
    if (Math.abs(net) >= 0.01 && Math.abs((line?.amount ?? 0) - Math.abs(net)) >= 0.01) continue;   // its line isn't there: leave it as it is
    const big = line && (line.fixBase ? line.fixBase.oneOff : line.oneOff);
    if (line) gone.add(line);
    for (const e of list) {
      if (e.fixBase) undoFix(e);
      else {
        const out = e.direction === 'out', note = e.note?.replace(/(?:^|; )netted$/, '');
        Object.assign(e, { type: out ? 'expense' : 'income', category: out ? 'Sent via InstaPay' : 'Received via InstaPay' });   // the people rules say the rest
        if (note) e.note = note; else delete e.note;
      }
      if (big) { oneOffs.add(`net-${e.id}`); if (e.amount >= line.amount) oneOffs.add(e.id); }
    }
  }
  if (gone.size) entries.splice(0, entries.length, ...entries.filter(e => !gone.has(e)));
  return oneOffs;
}
