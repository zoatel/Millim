/**
 * Household spending: things bought with your card for someone else (the household), that they pay back.
 *
 *  - When the setup says someone else uses your card for shared shopping (config().household): that card +
 *    those categories (+ not Apple Pay, if set) → "Household".
 *  - Anything you label "Household" yourself (e.g. a phone bought for a family member), whatever the setup.
 *  - Bought on installments → each installment is owed only once it's billed on a statement;
 *    the installments not billed yet are "scheduled" (they'll be paid back as they come).
 *  - Money from family pays these back: the purchase it matches (±5, they round), or the only run of purchases in a row
 *    that it matches together, otherwise the oldest. Whatever is left over stays family income.
 *  - Something returned to the shop is no longer owed.
 * Household is not your personal spending.
 */
import type { Entry } from './build.ts';
import { cur, household, idOf } from '../config.ts';

export interface InstallmentSchedule { total: number; monthly: number; months: number; billedOn: string[] }
/** Household state carried from frozen (statement-closed) months into the live window. */
export interface HouseholdCarry {
  open: { date: string; merchant: string; left: number }[];                     // owed, not paid back yet (with the time of day, when known)
  plans: { merchant: string; monthly: number; months: number; billed: number; remaining: number }[]; // installments still running
  /**
   * Owed after the card's last statement, but (partly) paid by transfers in months already closed: the account was
   * closed further than the card. The live window sees the purchase and not the transfer, so what's left comes from here.
   */
  prepaid?: { date: string; merchant: string; amount: number; left: number }[];
  /** Cash paybacks already used while closing, and what each paid: not applied twice, and owed again if undone. */
  cash?: Record<string, { date: string; merchant: string; paid: number }[]>;
}
export interface HouseholdResult {
  bought: number;
  paidBack: number;
  outstanding: number;            // billed / bought and not paid back yet
  scheduled: number;              // installments not billed yet — owed to you later
  open: { date: string; merchant: string; left: number }[];
  carry: HouseholdCarry;          // state to hand to the next (live) window
}
export interface HouseholdOptions {
  account: string;
  plans: InstallmentSchedule[];   // installment plans of purchases inside these entries
  carry: HouseholdCarry;          // state from earlier, frozen months
  billings: string[];             // statement dates in this window (each bills one installment of every running plan)
  cash: CashPayback[];            // paid back in cash, marked by you
  later: { ids: Set<string>; billings: string[] }; // while closing: purchases and installments the card's statements don't cover yet
  mine: Set<Entry>;               // the rule would take these, but you said they were yours
}
/**
 * The household paid you back in cash: no transfer to see, so you mark it.
 * items: the owed items you marked: it pays only those (without items: the oldest owed by then).
 * deposit: the cash deposit it went into. That deposit then shows as this payback plus the rest as your own cash.
 */
export interface CashPayback {
  id: string; date: string; amount: number; note?: string;
  items?: { date: string; merchant: string }[];
  deposit?: { date: string; time?: string; amount: number };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const ROUNDING = 5; // in your currency: paybacks are often rounded

type Due = { date: string; merchant: string; amount: number; left: number; later?: boolean; returned?: number };   // returned: by a return the card's statements don't cover yet

/** The setup's rule: bought with the shared card, in its categories, and not with your phone. */
export function isShared(e: Entry, account = household().account ?? idOf('credit')): boolean {
  const h = household();
  return h.enabled && e.type === 'expense' && e.account === account && h.categories.includes(e.category) && !(h.excludeApplePay && e.applePay);
}
/** By then? A line without a time (from a statement) counts for its whole day. */
const byThen = (a: string, b: string) => (a.length > 10 && b.length > 10 ? a <= b : a.slice(0, 10) <= b.slice(0, 10));

/** Which of the open items (oldest first) a transfer was for, when the amount says so. */
function meantFor(open: Due[], money: number): Due[] | undefined {
  const off = (d: Due) => Math.abs(d.left - money), one = open.reduce((a, b) => (off(b) < off(a) - 0.005 ? b : a));
  if (off(one) < ROUNDING) return [one];
  // several bought one after the other and paid together: only when a single run fits
  let run: Due[] | undefined;
  for (let i = 0; i < open.length; i++) for (let j = i, sum = 0; j < open.length && sum < money + ROUNDING; j++) {
    sum += open[j].left;
    if (j === i || Math.abs(sum - money) >= ROUNDING) continue;
    if (run) return;
    run = open.slice(i, j + 1);
  }
  return run;
}

/**
 * The owed items a cash payback was marked for, by day and name. The place may have been given another name since: then
 * what else is owed from that day, but only if it all adds up to exactly what was paid.
 */
function itemsOf(items: { date: string; merchant: string }[], amount: number, open: Due[]): Due[] {
  const day = (d: Due) => d.date.slice(0, 10), sum = (l: Due[]) => l.reduce((t, d) => t + d.left, 0);
  const named = open.filter(d => items.some(i => i.merchant === d.merchant && i.date === day(d))), rest = amount - sum(named);
  const lost = items.filter(i => !named.some(d => d.merchant === i.merchant && day(d) === i.date)), others = open.filter(d => !named.includes(d) && lost.some(i => i.date === day(d)));
  if (rest < 0.01 || !lost.length) return named;
  const one = others.find(d => Math.abs(d.left - rest) < 0.01);
  return one ? [...named, one] : others.length === lost.length && Math.abs(sum(others) - rest) < 0.01 ? [...named, ...others] : named;
}

export function settleHousehold(entries: Entry[], opts: Partial<HouseholdOptions> = {}): HouseholdResult {
  const { account = household().account ?? idOf('credit'), plans = [], carry, billings = [], cash = [], later, mine } = opts;
  let bought = 0, paidBack = 0, scheduled = 0;

  // 1) what is owed, and from when
  const dues: Due[] = (carry?.open ?? []).map(d => ({ ...d, amount: d.left }));
  const running: (HouseholdCarry['plans'][number] & { later?: boolean })[] = (carry?.plans ?? []).map(p => ({ ...p }));
  const owe = (date: string, merchant: string, amount: number, more: Partial<Due> = {}) => {   // less what was paid for it in a month already closed
    const same = carry?.prepaid?.filter(x => Math.abs(x.amount - amount) < 0.01) ?? [], pre = same.find(x => x.merchant === merchant) ?? same.find(x => x.date === date);   // (renamed since)
    dues.push({ date, merchant, amount, left: pre ? pre.left : amount, ...more });
  };
  for (const p of running) for (const d of billings) {
    if (p.billed >= p.months) break;
    p.billed++;
    const amount = p.billed === p.months ? p.remaining : p.monthly; // the last one absorbs the rounding
    p.remaining = r2(p.remaining - amount);
    owe(d, `${p.merchant} · installment ${p.billed}/${p.months}`, amount);
  }
  for (const p of running) scheduled += p.remaining;
  const take = (e: Entry) => { // is it the household's?
    if (isShared(e, account) && !mine?.has(e)) { e.category = 'Household'; e.note = [e.note, 'bought with your card for the household'].filter(Boolean).join('; '); }
    if (e.type !== 'expense' || e.category !== 'Household') return false;
    bought += e.amount;
    return true;
  };
  const dueOf = new Map<Entry, Due>(), free = [...plans];
  for (const e of entries) {
    if (e.amount <= 0 || !take(e)) continue;
    const k = free.findIndex(p => Math.abs(p.total - e.amount) < 1);
    if (k < 0) {
      const pre = carry?.prepaid?.find(x => x.date === e.date && Math.abs(x.amount - e.amount) < 0.01);
      const due: Due = { date: e.date, merchant: e.merchant, amount: e.amount, left: pre ? pre.left : e.amount, ...(later?.ids.has(e.id) ? { later: true } : {}) };
      dues.push(due); dueOf.set(e, due);
      continue;
    }
    const [plan] = free.splice(k, 1), billed = Math.min(plan.billedOn.length, plan.months), all = r2(plan.monthly * plan.months);
    let remaining = all - e.amount > 1 ? all : e.amount;   // with interest, what the bank bills is more than the price
    plan.billedOn.slice(0, billed).forEach((d, i) => {
      const amount = i === plan.months - 1 ? remaining : plan.monthly;
      remaining = r2(remaining - amount);
      owe(d, `${e.merchant} · installment ${i + 1}/${plan.months}`, amount);
    });
    scheduled += remaining;
    // (bought after the card's last statement: the live window sees the purchase again, and starts the plan itself)
    if (billed < plan.months) running.push({ merchant: e.merchant, monthly: plan.monthly, months: plan.months, billed, remaining, ...(later?.ids.has(e.id) ? { later: true } : {}) });
  }
  // cash used while closing: already taken off what's owed. If you undid it since, it's owed again.
  const cashDone: NonNullable<HouseholdCarry['cash']> = {};
  for (const [id, paid] of Object.entries(carry?.cash ?? {})) {
    if (cash.some(c => c.id === id)) continue;
    for (const x of paid) {
      const d = dues.find(y => y.merchant === x.merchant && y.date.slice(0, 10) === x.date);
      if (d) d.left = r2(d.left + x.paid); else dues.push({ date: x.date, merchant: x.merchant, amount: x.paid, left: x.paid });
    }
  }

  // returned to the shop: it belongs to whoever bought it, and it's no longer owed
  for (const e of entries) if (e.amount <= 0 && e.type === 'expense' && (e.category === 'Household' || isShared(e, account))) {
    const back = -e.amount, there = entries.filter(x => x.type === 'expense' && x.account === e.account && x.merchant === e.merchant && (dueOf.get(x)?.left ?? x.amount) >= back - 0.005 && byThen(x.date, e.date)).sort((a, b) => b.date.localeCompare(a.date));
    const same = there.find(x => Math.abs(x.amount - back) < 0.01), kinds = new Set(there.map(x => x.category === 'Household'));
    const from = same ?? (kinds.size === 1 ? there[0] : undefined);   // both of you bought there, for other amounts: can't tell
    if (from && from.category !== 'Household' && e.category !== 'Household') continue;   // you bought it, with your phone
    if (!take(e)) continue;
    const exact = (d: Due) => Number(Math.abs(d.left - back) < 0.01);
    const due = from ? dueOf.get(from) : there.length ? undefined   // (bought in a month that's closed: what's still owed there)
      : dues.filter(d => d.merchant === e.merchant && d.left >= back - 0.005 && byThen(d.date, e.date)).sort((a, b) => exact(b) - exact(a) || b.date.localeCompare(a.date))[0];
    if (!due) continue;
    const less = Math.min(due.left, back);
    due.left = r2(due.left - less);
    if (later?.ids.has(e.id)) due.returned = r2((due.returned ?? 0) + less);
  }

  // installments billed after the card's last statement: owed already, but the live window will bill them
  for (const p of later ? running : []) later!.billings.forEach((d, k) => {
    const n = p.billed + k + 1;
    if (n > p.months) return;
    const amount = n === p.months ? r2(p.remaining - p.monthly * k) : p.monthly;
    dues.push({ date: d, merchant: `${p.merchant} · installment ${n}/${p.months}`, amount, left: amount, later: true });
  });

  // 2) what they paid, in time order: family transfers, and cash you marked
  const extra: Entry[] = [];
  const payTransfer = (e: Entry) => {
    const open = dues.filter(d => d.left > 0.005 && byThen(d.date, e.date)).sort((a, b) => a.date.localeCompare(b.date));
    if (!open.length) return;
    let money = e.amount;
    for (const d of meantFor(open, money) ?? open) {
      if (money <= 0.005) break;
      const pay = Math.min(d.left, money);
      d.left = r2(d.left - pay); money = r2(money - pay); paidBack += pay;
      if (d.left < ROUNDING) { paidBack += d.left; d.left = 0; }   // short by a few pounds → settled
    }
    if (money < ROUNDING) money = 0;                                // over by a few pounds → still a payback
    const used = r2(e.amount - money);
    if (used <= 0) return;
    if (money > 0) { // the rest of the transfer is still family income
      const { fixBase: fix, ...rest } = e;                          // (a fix you made was about all of it)
      if (fix && fix.merchant !== e.merchant) delete rest.counterparty;   // a name you wrote yourself stays
      extra.push({ ...rest, id: `${e.id}-rest`, amount: money, source: 'derived', note: 'rest of the transfer after paying back household spending' });
    }
    Object.assign(e, { type: 'transfer', amount: used, category: 'Household payback', merchant: `${e.merchant} (payback)` });
  };
  // cash pays the items you marked, and nothing else; paying more than is owed isn't income
  const payCash = (c: CashPayback) => {
    const before = carry?.cash?.[c.id];
    let used = before ? r2(before.reduce((t, x) => t + x.paid, 0)) : 0;
    if (!before) {
      let money = c.amount;
      const paid: { date: string; merchant: string; paid: number }[] = [];
      const open = dues.filter(d => d.left > 0.005).sort((a, b) => a.date.localeCompare(b.date));
      const list = c.items?.length ? itemsOf(c.items, c.amount, open) : open.filter(d => byThen(d.date, c.date));
      const same = list.find(d => Math.abs(d.left - money) < 0.01);   // two from one place on one day: the one of this amount
      for (const d of same ? [same] : list) {
        if (money <= 0.005) break;
        const pay = Math.min(d.left, money);
        d.left = r2(d.left - pay); money = r2(money - pay); paidBack += pay;
        paid.push({ date: d.date.slice(0, 10), merchant: d.merchant, paid: r2(pay) });
      }
      used = r2(c.amount - money);
      cashDone[c.id] = paid;
    }
    // while closing, only what's owed is worked out: the live window adds the line, so an undo removes it
    if (used > 0 && !c.deposit && !later) extra.push({ id: `cash-${c.id}`, date: c.date.length > 10 ? c.date : `${c.date}T12:00`, account: idOf('current'), type: 'transfer', amount: used,
      currency: cur(), merchant: `Paid back by ${household().who} in cash`, category: 'Household payback', source: 'derived', needsReview: false, note: c.note });
  };
  [
    ...entries.filter(e => e.type === 'income' && e.category === 'Family' && !e.group).map(e => ({ date: e.date, pay: () => payTransfer(e) })),
    ...cash.map(c => ({ date: c.date, pay: () => payCash(c) })),
  ].sort((a, b) => a.date.localeCompare(b.date)).forEach(x => x.pay());
  entries.push(...extra);

  const owed = dues.filter(d => d.left > 0.005 && !d.later);
  // for the live window: it sees a return the card's statements don't cover yet again, so that one isn't taken off here
  const next = dues.map(d => ({ ...d, left: r2(d.left + (d.returned ?? 0)) }));
  const prepaid = next.filter(d => d.later && d.left < d.amount - 0.005).map(d => ({ date: d.date, merchant: d.merchant, amount: d.amount, left: d.left }));
  return {
    bought: r2(bought), paidBack: r2(paidBack), scheduled: r2(scheduled),
    outstanding: r2(owed.reduce((t, d) => t + d.left, 0)),
    open: owed.map(d => ({ date: d.date.slice(0, 10), merchant: d.merchant, left: d.left })),
    carry: { open: next.filter(d => d.left > 0.005 && !d.later).map(d => ({ date: d.date, merchant: d.merchant, left: d.left })), plans: running.filter(p => p.billed < p.months && !p.later), ...(prepaid.length ? { prepaid } : {}), ...(Object.keys(cashDone).length ? { cash: cashDone } : {}) },
  };
}

/**
 * A cash payback you deposited: the deposit shows as two lines, the household's payback and your own cash.
 * Runs when entries are read (closed months are stored unsplit), so undoing the payback restores the deposit.
 */
export function applyCashDeposits(entries: Entry[], cash: CashPayback[] = []): void {
  const left = new Map<Entry, number>();
  for (const c of cash) {
    const k = c.deposit;
    if (!k) continue;
    const candidates = entries.filter(e => e.date.slice(0, 10) === k.date && Math.abs(Math.abs(e.amount) - k.amount) < 0.01 && e.type !== 'expense' && !e.id.endsWith('-own'));
    const e = (k.time && candidates.find(x => x.date.slice(11, 16) === k.time)) || candidates[0];
    if (!e) continue;
    const free = left.get(e) ?? Math.abs(e.amount), amount = Math.min(free, c.amount);   // never more than was deposited
    left.set(e, r2(free - amount));
    if (amount > 0) entries.push({ ...e, id: `${e.id}-pb-${c.id}`, type: 'transfer', amount, merchant: `Paid back by ${household().who} (deposited)`, category: 'Household payback',
      source: 'derived', needsReview: false, note: c.items?.length ? `for ${c.items.map(i => i.merchant).join(', ')}` : 'cash they paid back' });
  }
  for (const [e, rest] of left) { e.amount = rest; e.note = [e.note, 'the rest is your own cash'].filter(Boolean).join('; '); }
}
