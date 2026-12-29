// The accounts of the setup, as statements describe them.
import { config, useConfig, type Account } from '../../src/config.ts';
import type { Combined } from '../../src/statements/read.ts';

/** A statement that closes on day N starts the next cycle the day after. */
export const cycleFrom = (closes: number) => (closes === 31 ? 1 : closes + 1);

/** An account or a card whose statement is added before its digits were ever typed: the statement fills them in. */
export function accountsWith({ debit, credit, found: f }: Pick<Combined, 'debit' | 'credit' | 'found'>): Account[] {
  const taken = new Set(config().accounts.flatMap(a => a.numbers)), free = (xs: string[]) => xs.filter(n => !taken.has(n));
  return config().accounts.map(a => {
    if (a.numbers.length) return a;
    if (a.kind === 'current') return Object.keys(debit).length ? { ...a, numbers: free(f.accountNumbers) } : a;
    return credit.length ? { ...a, numbers: free(f.cardNumbers), creditLimit: f.creditLimit ?? a.creditLimit, dueDay: f.dueDay ?? a.dueDay, cycleStartDay: f.closesOn ? cycleFrom(f.closesOn.day) : a.cycleStartDay } : a;
  });
}
/** Work something out as if these accounts were set up already. */
export function asIf<T>(accounts: Account[], work: () => T): T {
  const before = config(); useConfig({ ...before, accounts });
  try { return work(); } finally { useConfig(before); }
}
