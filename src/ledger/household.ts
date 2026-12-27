/**
 * Household spending: things bought with your card for someone else (the household), that they pay back.
 *
 *  - When the setup says someone else uses your card for shared shopping (config().household): that card +
 *    those categories (+ not Apple Pay, if set) → "Household".
 *  - Anything you label "Household" yourself (e.g. a phone bought for a family member), whatever the setup.
 *  - Bought on installments → each installment is owed only once it's billed on a statement;
 *    the installments not billed yet are "scheduled" (they'll be paid back as they come).
 *  - Money from family pays these back — an exact match first (±5, they round), otherwise the
 *    oldest. Whatever is left over stays family income. Household is not your personal spending.
 */
import type { Entry } from './build.ts';
import { cur, household, idOf } from '../config.ts';

export interface InstallmentSchedule { total: number; monthly: number; months: number; billedOn: string[] }
/** Household state carried from frozen (statement-closed) months into the live window. */
export interface HouseholdCarry {
  open: { date: string; merchant: string; left: number }[];                     // owed, not paid back yet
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

type Due = { date: string; merchant: string; amount: number; left: number; later?: boolean };

export function settleHousehold(entries: Entry[], opts: Partial<HouseholdOptions> = {}): HouseholdResult {
  const setup = household();
  const { account = setup.account ?? idOf('credit'), plans = [], carry, billings = [], cash = [], later } = opts;
  let bought = 0, paidBack = 0, scheduled = 0;

  // 1) what is owed, and from when
  const dues: Due[] = (carry?.open ?? []).map(d => ({ ...d, amount: d.left }));
  const running = (carry?.plans ?? []).map(p => ({ ...p }));
  for (const p of running) for (const d of billings) {
    if (p.billed >= p.months) break;
    p.billed++;
    const amount = p.billed === p.months ? p.remaining : p.monthly; // the last one absorbs the rounding
    p.remaining = r2(p.remaining - amount);
    const merchant = `${p.merchant} · installment ${p.billed}/${p.months}`;
    const pre = carry?.prepaid?.find(x => x.merchant === merchant);
    dues.push({ date: d, merchant, amount, left: pre ? pre.left : amount });
  }
  for (const p of running) scheduled += p.remaining;
  for (const e of entries) {
    const isGrocery = setup.enabled && e.type === 'expense' && e.account === account && setup.categories.includes(e.category) && !(setup.excludeApplePay && e.applePay);
    const labelled = e.type === 'expense' && e.category === 'Household';
    if (!isGrocery && !labelled) continue;
    e.category = 'Household';
    if (isGrocery) e.note = [e.note, 'bought with your card for the household'].filter(Boolean).join('; ');
    bought += e.amount;
    if (e.amount <= 0) continue; // refund of a household purchase

    const plan = plans.find(p => Math.abs(p.total - e.amount) < 1);
    if (!plan) {
      const pre = carry?.prepaid?.find(x => x.date === e.date && Math.abs(x.amount - e.amount) < 0.01);
      dues.push({ date: e.date, merchant: e.merchant, amount: e.amount, left: pre ? pre.left : e.amount, ...(later?.ids.has(e.id) ? { later: true } : {}) });
      continue;
    }
    plan.billedOn.forEach((d, k) => dues.push({ date: d, merchant: `${e.merchant} · installment ${k + 1}/${plan.months}`, amount: plan.monthly, left: plan.monthly }));
    const remaining = r2(e.amount - plan.monthly * plan.billedOn.length);
    scheduled += remaining;
    if (plan.billedOn.length < plan.months) running.push({ merchant: e.merchant, monthly: plan.monthly, months: plan.months, billed: plan.billedOn.length, remaining });
  }

  // installments billed after the card's last statement: owed already, but the live window will bill them
  for (const p of later ? running : []) later!.billings.forEach((d, k) => {
    const n = p.billed + k + 1;
    if (n > p.months) return;
    const amount = n === p.months ? r2(p.remaining - p.monthly * k) : p.monthly;
    dues.push({ date: d, merchant: `${p.merchant} · installment ${n}/${p.months}`, amount, left: amount, later: true });
  });

  // cash used while closing: already taken off what's owed. If you undid it since, it's owed again.
  const cashDone: NonNullable<HouseholdCarry['cash']> = {};
  for (const [id, paid] of Object.entries(carry?.cash ?? {})) {
    if (cash.some(c => c.id === id)) continue;
    for (const x of paid) {
      const d = dues.find(y => y.merchant === x.merchant && y.date.slice(0, 10) === x.date);
      if (d) d.left = r2(d.left + x.paid); else dues.push({ date: x.date, merchant: x.merchant, amount: x.paid, left: x.paid });
    }
  }

  // 2) what they paid, in time order: family transfers, and cash you marked
  const extra: Entry[] = [];
  const payTransfer = (e: Entry) => {
    const open = dues.filter(d => d.left > 0.005 && d.date <= e.date).sort((a, b) => a.date.localeCompare(b.date));
    if (!open.length) return;
    let money = e.amount;
    const exact = open.find(d => Math.abs(d.left - money) < ROUNDING);
    for (const d of exact ? [exact] : open) {
      if (money <= 0.005) break;
      const pay = Math.min(d.left, money);
      d.left = r2(d.left - pay); money = r2(money - pay); paidBack += pay;
      if (d.left < ROUNDING) { paidBack += d.left; d.left = 0; }   // short by a few pounds → settled
    }
    if (money < ROUNDING) money = 0;                                // over by a few pounds → still a payback
    const used = r2(e.amount - money);
    if (used <= 0) return;
    if (money > 0) // the rest of the transfer is still family income
      extra.push({ ...e, id: `${e.id}-rest`, amount: money, source: 'derived', note: 'rest of the transfer after paying back household spending' });
    Object.assign(e, { type: 'transfer', amount: used, category: 'Household payback', merchant: `${e.merchant} (payback)` });
  };
  // cash pays the items you marked, and nothing else; paying more than is owed isn't income
  const payCash = (c: CashPayback) => {
    const before = carry?.cash?.[c.id];
    let used = before ? r2(before.reduce((t, x) => t + x.paid, 0)) : 0;
    if (!before) {
      let money = c.amount;
      const paid: { date: string; merchant: string; paid: number }[] = [];
      const mine = (d: Due) => c.items?.length ? c.items.some(i => i.merchant === d.merchant && i.date === d.date.slice(0, 10)) : d.date <= c.date;
      for (const d of dues.filter(x => x.left > 0.005 && mine(x)).sort((a, b) => a.date.localeCompare(b.date))) {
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
    ...entries.filter(e => e.type === 'income' && e.category === 'Family').map(e => ({ date: e.date, pay: () => payTransfer(e) })),
    ...cash.map(c => ({ date: c.date, pay: () => payCash(c) })),
  ].sort((a, b) => a.date.localeCompare(b.date)).forEach(x => x.pay());
  entries.push(...extra);

  const left = dues.filter(d => d.left > 0.005 && !d.later);
  const prepaid = dues.filter(d => d.later && d.left < d.amount - 0.005).map(d => ({ date: d.date, merchant: d.merchant, amount: d.amount, left: d.left }));
  const open = left.map(d => ({ date: d.date.slice(0, 10), merchant: d.merchant, left: d.left }));
  return {
    bought: r2(bought), paidBack: r2(paidBack), scheduled: r2(scheduled),
    outstanding: r2(left.reduce((t, d) => t + d.left, 0)),
    open,
    carry: { open, plans: running.filter(p => p.billed < p.months), ...(prepaid.length ? { prepaid } : {}), ...(Object.keys(cashDone).length ? { cash: cashDone } : {}) },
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
    const rest = r2((left.get(e) ?? Math.abs(e.amount)) - c.amount);
    left.set(e, Math.max(0, rest));
    entries.push({ ...e, id: `${e.id}-pb-${c.id}`, type: 'transfer', amount: c.amount, merchant: `Paid back by ${household().who} (deposited)`, category: 'Household payback',
      source: 'derived', needsReview: false, note: c.items?.length ? `for ${c.items.map(i => i.merchant).join(', ')}` : 'cash they paid back' });
  }
  for (const [e, rest] of left) { e.amount = rest; e.note = [e.note, 'the rest is your own cash'].filter(Boolean).join('; '); }
}
