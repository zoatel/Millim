/**
 * Turns parsed SMS into a ledger, and uses the balances / available limits inside the SMS
 * to find money movements the bank never texted about (salary, interest, fees, autopay, FX).
 *
 * How: keep a running balance per account. Each SMS moves it by the known amount (+ known fees).
 * When an SMS reports the real balance, the difference ("gap") is something we didn't see —
 * it becomes an `inferred` entry with a best-guess label, and the running balance resets.
 */
import type { ParsedSms } from '../parser/types.ts';
import { POLICY, toLedger, type Policy } from './policy.ts';
import { accountById, accountOf, accountOfKind, type Account } from './accounts.ts';
import { FEES, fxNote } from './fees.ts';
import { config, cur } from '../config.ts';
import { categorize } from '../categorize/merchants.ts';

export interface Sms { id: string; receivedAt: string; parsed: ParsedSms }
/** A balance you read yourself (e.g. from the bank app). current: balance, credit: amount owed. */
export interface Anchor { account: string; at: string; value: number }

export interface Entry {
  id: string;
  date: string;                 // local YYYY-MM-DDTHH:MM
  account: string;
  type: 'expense' | 'income' | 'transfer';
  amount: number;               // expense: + spent / − refunded
  currency: string;
  merchant: string;
  category: string;
  source: 'sms' | 'fee' | 'inferred' | 'statement' | 'derived';
  applePay?: boolean;           // paid with your phone (vs the physical card)
  counterparty?: string;        // InstaPay: the other person's name as the bank wrote it
  direction?: 'in' | 'out';     // InstaPay with a person: money to you, or from you
  oneOff?: boolean;             // big unusual expense, left out of "typical month"
  raw?: string;                 // the place as the bank wrote it (e.g. "ANY TEST CANTEEN 2")
  baseName?: string;            // the built-in name, when one of your place rules renamed it
  baseCategory?: string;        // the built-in category, when one of your place rules changed it
  group?: string;               // id of a group you put this in (several withdrawals for one thing)
  groupName?: string;           // its reason, e.g. "Car deposit"
  groupBase?: { type: Entry['type']; category: string; oneOff?: boolean }; // how it was before the group, to undo it
  fixBase?: { key: string; type: Entry['type']; amount: number; merchant: string; category: string; oneOff?: boolean; note?: string; needsReview: boolean }; // how it was before your fix, to undo it
  needsReview: boolean;
  note?: string;
  smsId?: string;
}

export interface Book {
  entries: Entry[];
  /** current: balance. credit: amount owed. As of the last checkpoint/SMS. */
  balances: Record<string, { value: number; at: string }>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const addDays = (iso: string, d: number) => new Date(Date.parse(iso.slice(0, 10)) + d * 864e5).toISOString().slice(0, 10);

/** How an SMS moves each account (current: balance, credit: amount owed). */
function delta(p: ParsedSms, acc: Account): number {
  const a = p.amount ?? 0;
  if (acc.kind === 'current') {
    switch (p.effect) {
      case 'spend': case 'cash_withdrawal': case 'transfer_out': return -a;
      case 'refund': case 'transfer_in': case 'income': return a;
      case 'internal': return p.kind === 'cash_deposit' ? a : p.kind === 'account_transfer_out' ? -a : 0;
      default: return 0;
    }
  }
  switch (p.kind) {
    case 'card_purchase': return a;
    case 'refund': case 'fee_refund': case 'card_payment': return -a;
    default: return 0;
  }
}

export function buildBook(smsList: Sms[], anchors: Anchor[] = [], policy: Policy = POLICY): Book {
  const entries: Entry[] = [];
  const running = new Map<string, number>();
  const lastAt = new Map<string, string>();
  const at16 = (s: string) => s.slice(0, 16);

  const sorted = [...smsList].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));

  // Look-ups that need the whole history.
  const feeRefunds = sorted.filter(s => s.parsed.kind === 'fee_refund').map(s => s.parsed.amount!);
  const twinOf = new Set<string>(); // English "account debited" messages that duplicate a card payment
  for (const s of sorted) if (s.parsed.kind === 'account_transfer_out') {
    const t = Date.parse(s.receivedAt);
    if (sorted.some(o => o.parsed.kind === 'card_payment' && Math.abs(o.parsed.amount! - s.parsed.amount!) < 0.01
      && Math.abs(Date.parse(o.receivedAt) - t) < 15 * 60_000)) twinOf.add(s.id);
  }

  // Autopay: "سيتم خصم X ... في dd/mm" with no payment SMS afterwards → deducted silently.
  type Autopay = { amount: number; noticeAt: string; due: string; creditDone: boolean; currentDone: boolean };
  const autopays: Autopay[] = [];

  let fxEntry: Entry | undefined;        // a foreign-currency charge waiting for its EGP value
  const recentAtm = new Map<string, string>(); // ATM name → time, to label ATM refunds as Cash

  const push = (e: Omit<Entry, 'id'>) => { const x = { id: `${e.source}-${entries.length}`, ...e }; entries.push(x); return x; };

  function inferGap(acc: Account, gap: number, at: string) {
    const since = lastAt.get(acc.id);
    const between = since ? `between ${since.replace('T', ' ')} and ${at.replace('T', ' ')}` : '';
    const base = { date: at, account: acc.id, currency: cur(), source: 'inferred' as const };

    // Silent autopay of the credit card statement.
    for (const ap of autopays) {
      if (at < ap.noticeAt || at > addDays(ap.due, 3) + 'T23:59') continue;
      if (acc.kind === 'credit' && !ap.creditDone && gap <= -0.5 * ap.amount) {
        ap.creditDone = true;
        push({ ...base, type: 'transfer', amount: ap.amount, merchant: 'Credit card autopay', category: 'Transfer', needsReview: false, note: 'no SMS; matched to autopay notice' });
        gap = r2(gap + ap.amount);
      } else if (acc.kind === 'current' && !ap.currentDone && (ap.creditDone || gap <= -0.9 * ap.amount)) {
        ap.currentDone = true;
        gap = r2(gap + ap.amount); // the transfer entry is recorded once, on the card side
      }
    }
    if (acc.kind === 'credit') // FX fees we already recorded when the charge came in
      for (let k = 0; k < pendingFx.length && gap > 0.01;) {
        if (pendingFx[k] <= gap + 0.01) { gap = r2(gap - pendingFx[k]); pendingFx.splice(k, 1); } else k++;
      }
    if (Math.abs(gap) < 0.02) return; // rounding noise

    if (acc.kind === 'current') {
      if (gap > 0) {
        const extra = gap - policy.salary;
        const g = config().guess;
        if (policy.salary > 0 && extra >= -1 && extra <= g.interestUpTo) { // salary (+ interest that accrued since the last SMS)
          push({ ...base, type: 'income', amount: policy.salary, merchant: 'Salary', category: 'Salary', needsReview: false, note: `no SMS; ${between}` });
          if (extra >= 0.02) push({ ...base, type: 'income', amount: r2(extra), merchant: 'Interest / small credit', category: 'Interest', needsReview: false, note: between });
        }
        // what the setup's guessing rules say (Settings → Your money → How Millim names money without an SMS)
        else if (gap >= g.depositFrom) { const pay = Number(at.slice(8, 10)) >= g.salaryFromDay;
          push({ ...base, type: 'income', amount: gap, merchant: 'Deposit (no SMS)', category: pay ? 'Salary' : 'Other income', needsReview: true, note: `${pay ? 'probably salary; ' : ''}${between}` }); }
        else if (gap <= g.interestUpTo) push({ ...base, type: 'income', amount: gap, merchant: 'Interest / small credit', category: 'Interest', needsReview: false, note: between });
        else push({ ...base, type: 'income', amount: gap, merchant: 'Deposit (no SMS)', category: 'Other income', needsReview: true, note: between });
      } else {
        const fee = config().fees.knownFees.find(k => Math.abs(k.amount + gap) < 0.01)?.name ?? (gap > -1 ? 'Bank fee (no SMS)' : undefined);
        push({ ...base, type: 'expense', amount: -gap, merchant: fee ?? 'Debit (no SMS)', category: fee ? 'Bank Fees' : 'Uncategorized', needsReview: !fee, note: between });
      }
    } else {
      if (gap > 0) {
        const ins = config().fees.cardInsurance;
        const merchant = feeRefunds.some(f => Math.abs(f - gap) < 0.01) ? `${config().bank} card fee`
          : ins > 0 && Math.abs(gap - ins) < 0.01 && (Number(at.slice(8, 10)) <= 5 || Number(at.slice(8, 10)) >= 28) ? 'Card insurance (solidarity)'
          : gap < config().guess.smallCardFeeUnder ? 'Card fees (no SMS)' // stamp duty, FX fees, small settlement differences
          : undefined;
        push({ ...base, type: 'expense', amount: gap, merchant: merchant ?? 'Card charge (no SMS)', category: merchant ? 'Bank Fees' : 'Uncategorized', needsReview: !merchant, note: between });
      } else {
        push({ ...base, type: 'expense', amount: gap, merchant: 'Card credit (no SMS)', category: 'Uncategorized', needsReview: true, note: between });
      }
    }
  }

  function checkpoint(acc: Account, reported: number, at: string) {
    const prev = running.get(acc.id);
    let deferred = 0;
    if (prev !== undefined) {
      let gap = r2(reported - prev);

      // SMS sent in the same minute or two can be in either order relative to the balance the bank quotes.
      // (a) one we already applied wasn't included yet → move it after this checkpoint
      const near = (t: string) => Math.abs(Date.parse(t) - Date.parse(at)) <= 2 * 60_000;
      if (Math.abs(gap) >= 0.02) for (const x of recent.get(acc.id) ?? []) {
        if (near(x.at) && Math.abs(gap + x.move) < 0.02) { deferred = x.move; gap = 0; break; }
      }
      // (b) one that hasn't arrived yet is already included → apply it now
      if (Math.abs(gap) >= 0.02) for (let j = evIndex + 1; j < events.length && near(events[j].at); j++) {
        const y = events[j].sms;
        if (!y || accountOf(y.parsed)?.id !== acc.id || hasCheckpoint(y.parsed)) continue;
        if (Math.abs(gap - moveOf(y.parsed, acc)) < 0.02) { preApplied.add(y.id); gap = 0; break; }
      }

      if (fxEntry && fxEntry.account === acc.id) {
        // The jump in amount owed IS the EGP value of the foreign charge.
        fxEntry.note = `${fxEntry.currency} ${fxEntry.amount} → ${cur()} ${gap} (rate ${(gap / fxEntry.amount).toFixed(2)})`;
        fxEntry.amount = gap; fxEntry.currency = cur(); fxEntry.needsReview = false;
        gap = 0; fxEntry = undefined;
      }
      inferGap(acc, gap, at);
    }
    running.set(acc.id, r2(reported + deferred));
    lastAt.set(acc.id, at);
    recent.set(acc.id, []);
  }

  type Ev = { at: string; full: string; sms?: Sms; anchor?: Anchor };
  const hasCheckpoint = (p: ParsedSms) => p.balance !== undefined || p.availableLimit !== undefined;
  const feeOf = (p: ParsedSms) =>
    p.kind === 'instapay_out' ? FEES.instapay(p.amount!)
    : p.kind === 'atm_withdrawal' ? FEES.atm(p.merchant ?? '')
    : p.kind === 'card_purchase' && accountOf(p)?.kind === 'credit' && p.currency === cur() ? FEES.fx(p.merchant ?? '', p.amount!)
    : 0;
  // Current-account fees leave with the transaction. Card FX fees post a day or two later,
  // so they wait in `pendingFx` and are matched against the next unexplained increase.
  const moveOf = (p: ParsedSms, acc: Account) => r2(delta(p, acc) - (acc.kind === 'current' ? feeOf(p) : 0));
  const pendingFx: number[] = [];
  const recent = new Map<string, { at: string; move: number }[]>(); // balance moves since the last checkpoint
  const preApplied = new Set<string>();
  // Two messages can be delivered in reverse. Put them back only when their own balances prove it: the one that
  // happened first, plus the other's amount, gives exactly the other's balance (and the order they came in doesn't).
  const ordered = [...sorted];
  const valueOf = (p: ParsedSms, acc: Account) => acc.kind === 'current' ? p.balance : p.availableLimit !== undefined && acc.creditLimit ? r2(acc.creditLimit - p.availableLimit) : undefined;
  for (let pass = 0, moved = true; moved && pass < 5; pass++) {
    moved = false;
    const prevOf = new Map<string, number>();                      // account → index of its previous message
    for (let i = 0; i < ordered.length; i++) {
      const y = ordered[i], acc = accountOf(y.parsed);
      if (!acc) continue;
      const j = prevOf.get(acc.id); prevOf.set(acc.id, i);
      if (j === undefined) continue;
      const x = ordered[j], vx = valueOf(x.parsed, acc), vy = valueOf(y.parsed, acc);
      if (vx === undefined || vy === undefined || !x.parsed.occurredAt || !y.parsed.occurredAt || y.parsed.occurredAt >= x.parsed.occurredAt) continue;
      if (Math.abs(r2(vy + moveOf(x.parsed, acc)) - vx) >= 0.02 || Math.abs(r2(vx + moveOf(y.parsed, acc)) - vy) < 0.02) continue;
      ordered[j] = { ...y, receivedAt: x.receivedAt }; ordered[i] = { ...x, receivedAt: y.receivedAt };
      moved = true;
    }
  }
  const events: Ev[] = [
    ...ordered.map(s => ({ at: at16(s.receivedAt), full: s.receivedAt, sms: s })),
    ...anchors.map(a => ({ at: at16(a.at), full: a.at, anchor: a })),
  ].sort((a, b) => a.full.localeCompare(b.full));
  let evIndex = -1;

  for (const ev of events) {
    evIndex++;
    if (ev.anchor) { checkpoint(accountById(ev.anchor.account)!, ev.anchor.value, ev.at); continue; }
    const s = ev.sms!, p = s.parsed;
    const date = p.occurredAt ?? ev.at;

    if (p.kind === 'autopay_notice') {
      const [d, m] = String(p.extra!.dueDate).split('/');
      autopays.push({ amount: p.amount!, noticeAt: ev.at, due: `${ev.at.slice(0, 4)}-${m}-${d}`, creditDone: false, currentDone: false });
    }
    if (p.kind === 'card_payment') // a texted payment satisfies any matching notice
      for (const ap of autopays) if (Math.abs(ap.amount - p.amount!) < 1) ap.creditDone = ap.currentDone = true;

    const acc = accountOf(p);
    if (!acc) continue;

    // 1) the entry itself
    const e = toLedger(p, policy);
    if (e.type !== 'none' && !twinOf.has(s.id)) {
      let { category, needsReview } = e;
      if (p.kind === 'refund' && p.merchant && recentAtm.has(p.merchant)) { category = 'Cash'; needsReview = false; }
      const entry = push({ date, account: acc.id, type: e.type, amount: e.amount, currency: e.currency, merchant: e.merchant,
        category, source: 'sms', needsReview, smsId: s.id, ...(p.merchant && !p.counterparty ? { raw: p.merchant } : {}), ...(p.applePay ? { applePay: true } : {}), ...(p.counterparty ? { counterparty: p.counterparty, direction: p.kind === 'instapay_in' ? 'in' as const : 'out' as const } : {}) });
      if (e.currency !== cur()) fxEntry = entry;
    }
    if (p.kind === 'atm_withdrawal' && p.merchant) recentAtm.set(p.merchant, ev.at);

    // 2) fees the bank takes silently
    const fee = feeOf(p);
    if (fee && acc.kind === 'credit') pendingFx.push(fee);
    // A refunded foreign charge (e.g. a 1 EGP card check) never gets its FX fee.
    if (p.kind === 'refund' && acc.kind === 'credit' && p.merchant) {
      const f = FEES.fx(p.merchant, p.amount!);
      const k = entries.findLastIndex(e => e.source === 'fee' && e.account === acc.id && e.note === fxNote(categorize(p.merchant, p.amount).name) && Math.abs(e.amount - f) < 0.005);
      if (f && k >= 0) { entries.splice(k, 1); const j = pendingFx.indexOf(f); if (j >= 0) pendingFx.splice(j, 1); }
    }
    if (fee) push({ date, account: acc.id, type: 'expense', amount: fee, currency: cur(),
      merchant: p.kind === 'atm_withdrawal' ? 'ATM fee' : p.kind === 'instapay_out' ? 'InstaPay fee' : 'Foreign exchange fee',
      category: 'Bank Fees', source: 'fee', needsReview: false, smsId: s.id, note: p.kind === 'card_purchase' ? fxNote(categorize(p.merchant, p.amount).name) : undefined });

    // 3) move the running balance
    if (running.has(acc.id) && !(p.currency && p.currency !== cur()) && !preApplied.has(s.id)) {
      const move = moveOf(p, acc);
      running.set(acc.id, r2(running.get(acc.id)! + move));
      if (move) recent.set(acc.id, [...(recent.get(acc.id) ?? []), { at: ev.at, move }]);
    }
    // card payments also reduce the current account — handled by the English twin SMS when present
    if (p.kind === 'card_payment') {
      const cur = accountOfKind('current')!;
      const hasTwin = sorted.some(o => twinOf.has(o.id) && Math.abs(o.parsed.amount! - p.amount!) < 0.01 && Math.abs(Date.parse(o.receivedAt) - Date.parse(s.receivedAt)) < 15 * 60_000);
      if (!hasTwin && running.has(cur.id)) running.set(cur.id, r2(running.get(cur.id)! - p.amount!));
    }

    // 4) checkpoints reported inside the SMS
    if (acc.kind === 'current' && p.balance !== undefined) checkpoint(acc, p.balance, ev.at);
    if (acc.kind === 'credit' && p.availableLimit !== undefined && acc.creditLimit)
      checkpoint(acc, r2(acc.creditLimit - p.availableLimit), ev.at);
  }

  const balances: Book['balances'] = {};
  for (const [id, v] of running) balances[id] = { value: v, at: lastAt.get(id)! };
  entries.sort((a, b) => a.date.localeCompare(b.date));
  return { entries, balances };
}
