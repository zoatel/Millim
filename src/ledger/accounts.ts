// Accounts come from the app's setup (src/config.ts), never from the code.
import type { ParsedSms } from '../parser/types.ts';
import { accounts, accountById, accountOfKind, type Account } from '../config.ts';

export type { Account };
export { accounts, accountById, accountOfKind };

const CARD_KINDS = ['card_payment', 'card_statement', 'autopay_notice', 'installment_plan', 'fee_refund', 'limit_change'];
/**
 * Which of your accounts an SMS is about, by the last 4 digits it mentions. No digits: only a salary, which goes to the
 * current account. An account in another currency is never one of yours, even when its card is.
 */
export function accountOf(p: ParsedSms): Account | undefined {
  if (p.accountCurrency) return undefined;
  if (!p.card) return p.kind === 'salary' ? accountOfKind('current') : undefined;
  const mine = accounts().filter(a => a.numbers.includes(p.card!));
  if (mine.length < 2) return mine[0];
  // The credit card and the account end in the same digits: what the message says tells them apart. Only the credit card
  // has a limit, and only its refunds come without a balance or a reference.
  const credit = p.availableLimit !== undefined || CARD_KINDS.includes(p.kind) || (p.kind === 'refund' && p.balance === undefined && !p.reference);
  return mine.find(a => a.kind === (credit ? 'credit' : 'current')) ?? mine[0];
}
