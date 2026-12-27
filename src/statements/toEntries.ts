/** Statement lines → ledger entries (same Entry shape the SMS engine produces). */
import type { Entry } from '../ledger/build.ts';
import { plainDescription, type DebitTxn } from './cibDebit.ts';
import type { CreditStatement } from './cibCredit.ts';
import { categorize } from '../categorize/merchants.ts';
import { FEES, fxNote } from '../ledger/fees.ts';
import { cur } from '../config.ts';
import { personFor, type Rules } from '../ledger/rules.ts';

type NewEntry = Omit<Entry, 'id'>;
const r2 = (n: number) => Math.round(n * 100) / 100;
const title = (s: string) => s.toLowerCase().replace(/\b\p{L}/gu, c => c.toUpperCase());

export function debitStatementEntries(txns: DebitTxn[], account: string, rules: Rules): NewEntry[] {
  const out: NewEntry[] = [];
  const seenSalary = new Set<string>();
  const base = (t: DebitTxn) => ({ date: t.date, account, currency: cur(), source: 'statement' as const, needsReview: false, note: t.ref });
  const fee = (t: DebitTxn, amount: number, merchant: string) =>
    out.push({ ...base(t), type: 'expense', amount: t.amount > 0 ? -amount : amount, merchant, category: 'Bank Fees' });

  for (const t of txns) {
    const b = { ...base(t), ...(t.counterparty ? { counterparty: t.counterparty, direction: t.amount > 0 ? 'in' as const : 'out' as const } : {}) }, amt = Math.abs(t.amount);
    switch (t.kind) {
      case 'card_purchase': case 'instapay_purchase': {
        const { name, category } = categorize(t.merchant, amt);
        // −t.amount: a purchase the bank gave back is on the statement as money in
        out.push({ ...b, type: 'expense', amount: -t.amount, merchant: name, category, needsReview: category === 'Uncategorized', ...(t.merchant ? { raw: t.merchant } : {}) });
        break;
      }
      case 'refund': {
        const { name, category } = categorize('InstaPay topup');
        out.push({ ...b, type: 'expense', amount: -amt, merchant: name, category });
        break;
      }
      case 'instapay_out': {
        const net = t.amount > 0 ? -amt : r2(amt - (t.fee ?? 0)); // a transfer that came back
        const who = personFor(rules, t.counterparty);
        if (who?.as === 'wallet') out.push({ ...b, type: 'expense', amount: net, merchant: `${who.label} top-up`, category: who.category ?? 'Wallet top-ups' });
        else if (who?.as === 'family') out.push({ ...b, type: 'expense', amount: net, merchant: who.label, category: 'Family' });
        else out.push({ ...b, type: 'expense', amount: net, merchant: who?.label ?? title(t.counterparty ?? 'InstaPay transfer'), category: 'Sent via InstaPay', needsReview: !who });
        if (t.fee) fee(t, t.fee, 'InstaPay fee');
        break;
      }
      case 'instapay_in': {
        const who = personFor(rules, t.counterparty);
        if (who?.as === 'wallet') out.push({ ...b, type: 'transfer', amount: amt, merchant: `From ${who.label}`, category: 'Transfer' });
        else out.push({ ...b, type: 'income', amount: amt, merchant: who?.label ?? title(t.counterparty ?? 'InstaPay'),
          category: who?.as === 'family' ? 'Family' : 'Received via InstaPay' });
        break;
      }
      case 'atm_withdrawal': {
        if (t.amount > 0) { out.push({ ...b, type: 'expense', amount: -amt, merchant: 'ATM withdrawal', category: 'Cash' }); break; } // cash the machine didn't give
        const atmCost = FEES.atm(t.merchant ?? ''), atmFee = atmCost > 0 && Math.abs(((amt - atmCost) % 50 + 50) % 50) < 0.005 ? atmCost : 0; // statement shows withdrawal + fee together
        out.push({ ...b, type: 'expense', amount: amt - atmFee, merchant: 'ATM withdrawal', category: 'Cash' });
        if (atmFee) fee(t, atmFee, 'ATM fee');
        break;
      }
      case 'salary': {
        const label = t.purpose ?? 'SALARY';
        const extra = seenSalary.has(label); // same "SALARY AUG 2026" label twice → second is extra
        seenSalary.add(label);
        out.push({ ...b, type: 'income', amount: amt, merchant: extra ? 'Extra pay' : 'Salary', category: extra ? 'Extra work' : 'Salary' });
        break;
      }
      case 'interest': out.push({ ...b, type: 'income', amount: amt, merchant: 'Credit interest', category: 'Interest' }); break;
      case 'bank_fee': fee(t, amt, t.merchant ?? 'Bank fee'); break;
      case 'card_payment': out.push({ ...b, type: 'transfer', amount: amt, merchant: 'Credit card payment', category: 'Transfer' }); break;
      case 'cash_deposit': out.push({ ...b, type: 'transfer', amount: amt, merchant: 'Cash deposit', category: 'Transfer' }); break;
      case 'other_in': out.push({ ...b, type: 'income', amount: amt, merchant: 'Incoming transfer', category: 'Other income', needsReview: true }); break;
      default: out.push({ ...b, type: t.amount < 0 ? 'expense' : 'income', amount: amt, raw: t.description, merchant: plainDescription(t.description), category: t.amount < 0 ? 'Uncategorized' : 'Other income', needsReview: true });
    }
  }
  return out;
}

export function creditStatementEntries(statements: CreditStatement[], account: string): NewEntry[] {
  const out: NewEntry[] = [];
  for (const s of statements) for (const t of s.txns) {
    const b = { date: t.date, account, currency: cur(), source: 'statement' as const, needsReview: false, note: `posted ${t.posted}` };
    switch (t.kind) {
      case 'purchase': case 'refund': {
        const { name, category } = categorize(t.description, t.amount);
        out.push({ ...b, type: 'expense', amount: t.amount, merchant: name, category, needsReview: category === 'Uncategorized', raw: t.description });
        break;
      }
      case 'payment': out.push({ ...b, type: 'transfer', amount: -t.amount, merchant: 'Credit card payment', category: 'Transfer' }); break;
      case 'fx_fee': {
        // link to the foreign charge it belongs to (same day, fee = 3% of it)
        const parent = s.txns.find(p => p.kind === 'purchase' && p.date === t.date && Math.abs(Math.floor(p.amount * 3 + 1e-6) / 100 - t.amount) < 0.005);
        out.push({ ...b, type: 'expense', amount: t.amount, merchant: 'Foreign exchange fee', category: 'Bank Fees',
          note: parent ? fxNote(categorize(parent.description, parent.amount).name) : b.note });
        break;
      }
      case 'card_fee': case 'fee_reversal': out.push({ ...b, type: 'expense', amount: t.amount, merchant: 'Annual card fee', category: 'Bank Fees' }); break;
      case 'insurance': out.push({ ...b, type: 'expense', amount: t.amount, merchant: 'Card insurance (solidarity)', category: 'Bank Fees' }); break;
      case 'stamp_duty': out.push({ ...b, type: 'expense', amount: t.amount, merchant: 'Stamp duty', category: 'Bank Fees' }); break;
    }
  }
  return out;
}
