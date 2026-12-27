/**
 * Money back and forth with the same person (friends splitting bills, family) is netted per
 * person per month: only the difference counts. 400 sent + 300 received in October → 100 spent.
 */
import type { Entry } from './build.ts';

const SENT = new Set(['Sent via InstaPay', 'Family']);
const GOT = new Set(['Received via InstaPay', 'Family']);
const key = (e: Entry) => `${e.merchant.toLowerCase().replace(/[^\p{L}]/gu, '')}|${e.date.slice(0, 7)}`;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function netPeople(entries: Entry[]): number {
  const groups = new Map<string, Entry[]>();
  for (const e of entries) {
    const sent = e.type === 'expense' && SENT.has(e.category) && e.amount > 0;
    const got = e.type === 'income' && GOT.has(e.category);
    if (!sent && !got) continue;
    if (/^instapay( transfer)?$/i.test(e.merchant)) continue; // SMS without a name: can't tell who
    groups.set(key(e), [...(groups.get(key(e)) ?? []), e]);
  }

  let n = 0;
  for (const list of groups.values()) {
    const out = list.filter(e => e.type === 'expense'), back = list.filter(e => e.type === 'income');
    if (!out.length || !back.length) continue;
    const sent = out.reduce((t, e) => t + e.amount, 0), got = back.reduce((t, e) => t + e.amount, 0);
    const net = r2(sent - got);
    const last = { ...list.reduce((a, b) => (a.date > b.date ? a : b)) };
    const sentCategory = out[0].category, gotCategory = back[0].category; // before relabelling below
    for (const e of list) Object.assign(e, { type: 'transfer', category: 'Settled with people', note: [e.note, 'netted'].filter(Boolean).join('; ') });
    if (Math.abs(net) >= 0.01) entries.push({
      ...last, id: `net-${last.id}`, source: 'derived', needsReview: out.some(e => e.needsReview) && net > 0,
      type: net > 0 ? 'expense' : 'income', amount: Math.abs(net), direction: net > 0 ? 'out' : 'in',
      category: net > 0 ? sentCategory : gotCategory,
      note: `net for ${last.date.slice(0, 7)}: sent ${r2(sent)}, received ${r2(got)}`,
    });
    n++;
  }
  return n;
}
