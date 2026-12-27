// Accounts come from the app's setup (src/config.ts), never from the code.
import type { ParsedSms } from '../parser/types.ts';
import { accounts, accountById, accountOfKind, type Account } from '../config.ts';

export type { Account };
export { accounts, accountById, accountOfKind };

/** Which of your accounts an SMS is about, by the last 4 digits it mentions. */
export function accountOf(p: ParsedSms): Account | undefined {
  if (p.kind === 'salary') return accountOfKind('current');
  if (!p.card) return undefined;
  return accounts().find(a => a.numbers.includes(p.card!));
}
