// Saving what you say about one payment: for this one only, or for every payment from its place; and taking it back.
// Used by the payment's sheet and by Review.
import { useRef } from 'preact/hooks';
import { api, type Entry as Sent, type PlaceList } from './api.ts';
import { CATEGORY_CHOICES, INCOME_CHOICES, isPlace } from './categories.ts';
import { cur, readable, time } from './format.ts';
import { toast } from './ui.tsx';
import { household } from '../../src/config.ts';
import { categorize } from '../../src/categorize/merchants.ts';

export type Entry = Sent & { fixBase?: object };   // fixBase: how it was before a change you made to it

/** Still in another currency: nothing counts it until the bank says what it is in yours. */
export const isForeign = (e: { currency?: string }) => !!e.currency && e.currency !== cur();
/** Millim isn't sure about it (a transfer is never asked about: it isn't spending or income). */
export const isAsked = (e: Pick<Entry, 'needsReview' | 'type'>) => e.needsReview && e.type !== 'transfer';
/** Its time of day. Midnight means the bank gave only the day. */
export const clock = (e: { date: string }) => { const t = time(e.date); return t === '00:00' ? '' : t; };
/** What it could be: not "paid back by friends" for money you paid, nor "none" for what has none. */
export const choicesFor = (e: Entry) => (e.type === 'income' ? INCOME_CHOICES : CATEGORY_CHOICES.filter(c => (c !== 'Paid back by friends' || e.amount < 0) && (c !== 'Uncategorized' || c !== e.category)));

/** What's unusual about it, in a sentence. */
export function about(e: Entry): string {
  if (isForeign(e)) return `This is in ${e.currency}. It counts once the bank says how much it is in ${cur()}.`;
  if (e.source === 'inferred') {
    const [, d1, t1, d2, t2] = e.note?.match(/between (\S+) (\d\d:\d\d) and (\S+) (\d\d:\d\d)/) ?? [];
    return `The bank sent no message for this.${!d1 ? '' : d1 === d2 ? ` Your balance changed ${t1 === t2 ? `at ${t1}` : `between ${t1} and ${t2}`}.` : ` Your balance changed between ${readable(`${d1} ${t1}`)} and ${readable(`${d2} ${t2}`)}.`}${/probably salary/.test(e.note ?? '') ? ' It may be your salary.' : ''}`;
  }
  if (isAsked(e) && !['Uncategorized', 'Sent via InstaPay'].includes(e.category)) return "The bank's message was worded in a new way. Is this right?";
  return e.note ? readable(e.note) : '';
}

/** The names a place rule should cover for this entry: its built-in name, and the one the bank text gives today. */
function placeNames(e: Entry): string[] {
  const names = [e.baseName ?? e.merchant];
  if (e.raw) { const n = categorize(e.raw, e.amount).name; if (!names.includes(n)) names.push(n); }
  return names;
}
/**
 * Can this be said of every payment from the place? Not when the category is about who or how, instead of what the place
 * is (family, cash, shared shopping), and not for shared shopping turned back into the category that makes it shared.
 */
export function canBeAll(e: Entry, category: string): boolean {
  if (!isPlace(e) || category === e.category) return isPlace(e);
  const h = household();
  return category !== 'Household' && isPlace({ ...e, category }) && !(e.category === 'Household' && h.enabled && h.categories.includes(category));
}
/** ...and is it, unless you say otherwise? Something that wasn't shared shopping after all is usually only this once. */
export const isAll = (e: Entry, category: string, said: boolean | null) => canBeAll(e, category) && (said ?? !(e.category === 'Household' && category !== 'Household'));

type Before = Promise<PlaceList | null>;
/** The places as they are before you save, asked for as soon as they're needed, so that Save doesn't wait: they're what Undo goes back to. */
export function useBefore(on: boolean) {
  const was = useRef<Before | null>(null);
  if (on) was.current ??= api<PlaceList>('places').catch(() => null);
  return was;
}
type Undo = () => Promise<unknown>;
/** How to put the place back, unless it's about to become one with another place. */
async function placeBack(e: Entry, label: string, before: Before | null): Promise<Undo | undefined> {
  const list = await Promise.race([before, new Promise<null>(r => setTimeout(() => r(null), 1000))]);
  const rules = list?.places.flatMap(p => p.rule ?? []), old = rules?.find(r => r.label === e.merchant);
  if (!rules || (label !== e.merchant && rules.some(r => r.label === label))) return undefined;
  return () => old
    ? api('places', { body: { previousLabel: label, label: old.label, names: old.match, category: old.category ?? null, patterns: old.patterns ?? [], exact: !!old.exact, amount: old.amount ?? null } })
    : api(`places?label=${encodeURIComponent(label)}`, { method: 'DELETE' }).catch(x => { if (x.status !== 404) throw x; });
}

/** Saves it, only what changed, and gives a way to undo it when there's one that really puts everything back. */
export async function saveChange(e: Entry, to: { category: string; label?: string; oneOff?: boolean; all?: boolean }, before: Before | null = null): Promise<Undo | undefined> {
  const label = to.label?.trim() || e.merchant, moved = to.category !== e.category, renamed = label !== e.merchant, all = !!to.all && (moved || renamed);
  const at = { date: e.date, amount: Math.abs(e.amount) }, undo: (Undo | undefined)[] = [];
  if (all) {
    undo.push(await placeBack(e, label, before));
    await api('places', { body: { previousLabel: e.merchant, add: placeNames(e), label, ...(moved ? { category: to.category } : {}) } });
  }
  // about this payment alone. One that was asked about also needs its answer, unless the place's new category is the answer;
  // and one you changed by itself before keeps that change, whatever its place becomes, unless it's changed too.
  const mine = !all || !!e.fixBase;
  const own = { ...((mine && moved) || (e.needsReview && !(all && moved)) ? { category: to.category } : {}), ...(mine && renamed ? { label } : {}), ...(moved && to.category === 'Transfer' ? { type: 'transfer' } : {}),
    ...(to.oneOff !== undefined && to.oneOff !== !!e.oneOff ? { oneOff: to.oneOff } : {}) };
  if (Object.keys(own).length) {
    await api('review', { body: { ...at, ...own } });
    undo.push(e.fixBase ? undefined : () => api('review', { body: { ...at, remove: true } }));   // (an earlier change of yours would go with it)
  }
  return undo.every(Boolean) ? async () => { for (const u of undo.reverse()) await u!(); } : undefined;
}

/** Everything on the screen, and what other screens keep of this month, is read again. */
export function refresh(date?: string) {
  dispatchEvent(new Event('millim:refresh'));
  if (date) api(`entries?month=${date.slice(0, 7)}`).catch(() => {});
}
/** "Saved", with Undo when it can be undone. */
export function sayWithUndo(words: string, undo: Undo | undefined, done: () => void) {
  toast(words, undo && { name: 'Undo', run: () => { undo().then(() => { done(); toast('Undone'); }, x => toast(String((x as Error).message))); } });
}
