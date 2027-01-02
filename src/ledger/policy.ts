import type { ParsedSms } from '../parser/types.ts';
import { categorize, type Category } from '../categorize/merchants.ts';
import { cur } from '../config.ts';

/** Your choices about what counts as spending. Change here, everything follows. */
export const POLICY = {
  /** You rarely use cash and don't log cash purchases, so a withdrawal = money spent. */
  atmCountsAsSpending: true,
  /** InstaPay SMS don't name the recipient. Count as spending until you reclassify. */
  instapayOutCountsAsSpending: true,
  /** 'full' = whole price in the month you buy; installment plans are informational only. */
  installments: 'full' as 'full' | 'monthly',
  /** Fixed monthly salary, set in Settings (state.policy). It arrives with no SMS, so it's recognised from the jump in balance. 0 = not set yet. */
  salary: 0,
  /** The same when it's paid in parts, each on a day of its own. Empty: one amount. */
  salaryParts: [] as number[],
  /** The day of the month it comes, when you know it, for each part: 31 is the last day, 0 isn't set. Empty: worked out from the days it came. */
  salaryDays: [] as number[],
  /** A single expense at least this big is a one-off (phone, customs…) and kept out of the typical month. */
  oneOffThreshold: 10000,
};
export type Policy = typeof POLICY;

export interface LedgerEntry {
  type: 'expense' | 'income' | 'transfer' | 'none';
  /** expense: positive = spent, negative = refund. income/transfer: positive amount. */
  amount: number;
  currency: string;
  merchant: string;
  category: Category | IncomeCategory | 'Transfer';
  /** Ask the user (e.g. "who was this InstaPay for?") or convert currency. */
  needsReview: boolean;
}

export type IncomeCategory = 'Salary' | 'Extra work' | 'Interest' | 'Family' | 'Received via InstaPay' | 'Other income';

/** Money moving between your own accounts, named the way you'd say it. */
const INTERNAL_NAME: Record<string, string> = { card_payment: 'Credit card payment', account_transfer_out: 'Transfer to credit card', cash_deposit: 'Cash deposit' };

const NONE = (): LedgerEntry => ({ type: 'none', amount: 0, currency: cur(), merchant: '', category: 'Uncategorized', needsReview: false });

export function toLedger(p: ParsedSms, policy: Policy = POLICY): LedgerEntry {
  const amount = p.amount ?? 0;
  const currency = p.currency ?? cur();
  const foreign = currency !== cur();
  const base = { amount, currency, needsReview: foreign || !!p.loose };   // read by its parts, not in words we know: worth a look

  switch (p.effect) {
    case 'spend':
    case 'refund': {
      const { name, category } = p.loose && p.merchant === 'Bank fee' ? { name: p.merchant, category: 'Bank Fees' as const } : categorize(p.merchant, amount);
      return { ...base, type: 'expense', amount: p.effect === 'spend' ? amount : -amount, merchant: name, category,
        needsReview: base.needsReview || category === 'Uncategorized' };
    }
    case 'cash_withdrawal':
      return policy.atmCountsAsSpending
        ? { ...base, type: 'expense', merchant: 'ATM withdrawal', category: 'Cash' }
        : { ...base, type: 'transfer', merchant: 'ATM withdrawal', category: 'Transfer' };
    case 'transfer_out': {
      const merchant = p.kind === 'instapay_out' ? 'InstaPay transfer' : 'Bank transfer';
      return policy.instapayOutCountsAsSpending
        ? { ...base, type: 'expense', merchant, category: 'Sent via InstaPay', needsReview: true }
        : { ...base, type: 'transfer', merchant, category: 'Transfer', needsReview: true };
    }
    case 'transfer_in':
      return { ...base, type: 'income', merchant: p.counterparty ?? 'InstaPay', category: 'Received via InstaPay' };
    case 'income':
      return { ...base, type: 'income', merchant: p.merchant ?? 'Income', category: p.kind === 'salary' ? 'Salary' : 'Other income' };
    case 'internal':
      return { ...base, type: 'transfer', merchant: INTERNAL_NAME[p.kind] ?? 'Transfer', category: 'Transfer' };
    default:
      return NONE();
  }
}
