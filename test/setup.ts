// A made-up user for the tests: fake card numbers and neutral account ids (nothing about a real person).
import { useConfig } from '../src/config.ts';

export const TEST_CONFIG = useConfig({
  bank: 'CIB', timeZone: 'Africa/Cairo', currency: 'EGP',
  accounts: [
    { id: 'current', kind: 'current', name: 'Test current account', short: 'Debit', numbers: ['1111', '2222'] },
    { id: 'credit', kind: 'credit', name: 'Test credit card', short: 'Credit card', numbers: ['3333'], creditLimit: 50000, cycleStartDay: 11, dueDay: 5 },
  ],
  // the made-up user's family shops with the credit card (most household tests need it)
  household: { enabled: true, who: 'test family', categories: ['Groceries'], excludeApplePay: true },
  widget: { showOwed: false, incomeInRecent: false },
});
