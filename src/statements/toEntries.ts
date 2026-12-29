/** Statement lines → ledger entries (same Entry shape the SMS engine produces). */
import type { Entry } from '../ledger/build.ts';
import { plainDescription, type DebitTxn } from './cibDebit.ts';
import { r2 } from './text.ts';
import type { CreditStatement } from './cibCredit.ts';
import { categorize } from '../categorize/merchants.ts';
import { FEES, fxNote, fxOf } from '../ledger/fees.ts';
import { cur } from '../config.ts';
import { personFor, type Rules } from '../ledger/rules.ts';

type NewEntry = Omit<Entry, 'id'>;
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
        // who gave it back: a shop, or InstaPay for a phone recharge (the line is cut before its name)
        const from = t.merchant && !/^InstaPay\b/i.test(t.merchant) ? t.merchant : undefined, { name, category } = categorize(from ?? 'InstaPay topup');
        out.push({ ...b, type: 'expense', amount: -t.amount, merchant: name, category, needsReview: category === 'Uncategorized', ...(from ? { raw: from } : {}) });
        break;
      }
      case 'instapay_out': case 'instapay_in': {
        const who = personFor(rules, t.counterparty);
        if (t.kind === 'instapay_in' && t.amount > 0) {
          if (who?.as === 'wallet') out.push({ ...b, type: 'transfer', amount: amt, merchant: `From ${who.label}`, category: 'Transfer' });
          else out.push({ ...b, type: 'income', amount: amt, merchant: who?.label ?? title(t.counterparty ?? 'InstaPay'),
            category: who?.as === 'family' ? 'Family' : 'Received via InstaPay' });
          break;
        }
        // sent; or sent and returned (money in), or received and taken back (money out): the opposite of what it undoes
        const net = t.amount > 0 ? -amt : r2(amt - (t.fee ?? 0));
        if (who?.as === 'wallet') out.push({ ...b, type: 'expense', amount: net, merchant: `${who.label} top-up`, category: who.category ?? 'Wallet top-ups' });
        else if (who?.as === 'family') out.push({ ...b, type: 'expense', amount: net, merchant: who.label, category: 'Family' });
        else out.push({ ...b, type: 'expense', amount: net, merchant: who?.label ?? title(t.counterparty ?? 'InstaPay transfer'), category: 'Sent via InstaPay', needsReview: !who });
        if (t.fee && t.amount < 0) fee(t, t.fee, 'InstaPay fee');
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
        // the same "SALARY AUG 2026" twice: the second is extra. A salary line that names no month says nothing about that
        const extra = !!t.purpose && seenSalary.has(t.purpose);
        if (t.purpose) seenSalary.add(t.purpose);
        out.push({ ...b, type: 'income', amount: amt, merchant: extra ? 'Extra pay' : 'Salary', category: extra ? 'Extra work' : 'Salary' });
        break;
      }
      case 'interest': out.push({ ...b, type: 'income', amount: amt, merchant: 'Credit interest', category: 'Interest' }); break;
      case 'bank_fee': fee(t, amt, t.merchant ?? 'Bank fee'); break;
      case 'card_payment': out.push({ ...b, type: 'transfer', amount: amt, merchant: 'Credit card payment', category: 'Transfer' }); break;
      case 'cash_deposit': out.push({ ...b, type: 'transfer', amount: amt, merchant: 'Cash deposit', category: 'Transfer' }); break;
      case 'other_in': out.push({ ...base(t), type: 'income', amount: t.amount, merchant: t.counterparty ? title(t.counterparty) : 'Incoming transfer', category: 'Other income', needsReview: true }); break;
      default: out.push({ ...b, type: t.amount < 0 ? 'expense' : 'income', amount: amt, raw: t.description, merchant: plainDescription(t.description), category: t.amount < 0 ? 'Uncategorized' : 'Other income', needsReview: true });
    }
  }
  return out;
}

/** A card fee by the bank's words. Reversing one keeps its name, so the two cancel. */
function cardFee(text: string): string {
  const s = text.replace(/^Reverse\s+/i, '');
  return /annual/i.test(s) ? 'Annual card fee' : /stamp duty/i.test(s) ? 'Stamp duty' : /insurance/i.test(s) ? 'Card insurance (solidarity)' : /interest|finance charge/i.test(s) ? 'Card interest' : plainDescription(s);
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
        // link to the foreign charge it belongs to (same day, and the fee is right for it)
        const parent = s.txns.find(p => p.kind === 'purchase' && p.date === t.date && Math.abs(fxOf(p.amount) - t.amount) < 0.005);
        out.push({ ...b, type: 'expense', amount: t.amount, merchant: 'Foreign exchange fee', category: 'Bank Fees',
          note: parent ? fxNote(categorize(parent.description, parent.amount).name) : b.note });
        break;
      }
      case 'card_fee': case 'fee_reversal': out.push({ ...b, type: 'expense', amount: t.amount, merchant: cardFee(t.description), category: 'Bank Fees' }); break;
      case 'cash': out.push({ ...b, type: 'expense', amount: t.amount, merchant: 'ATM withdrawal', category: 'Cash' }); break;
      case 'insurance': out.push({ ...b, type: 'expense', amount: t.amount, merchant: 'Card insurance (solidarity)', category: 'Bank Fees' }); break;
      case 'stamp_duty': out.push({ ...b, type: 'expense', amount: t.amount, merchant: 'Stamp duty', category: 'Bank Fees' }); break;
    }
  }
  return out;
}
