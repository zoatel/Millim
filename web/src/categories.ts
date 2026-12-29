// The categories you can pick in the app (same names the server uses: src/categorize/merchants.ts).
export const CATEGORY_CHOICES = [
  'Food & Drinks', 'Food Delivery', 'Groceries', 'Transport', 'Shopping', 'Clothing', 'Subscriptions', 'Bills & Phone',
  'Entertainment', 'Shipping', 'Government & Fees', 'Bank Fees', 'Health', 'Beauty & Care', 'Education', 'Travel', 'Charity', 'Investing', 'Cash', 'Sent via InstaPay',
  'Wallet top-ups', 'Family', 'Household', 'Paid back by friends', 'Uncategorized',
];
export const INCOME_CHOICES = ['Salary', 'Extra work', 'Interest', 'Family', 'Received via InstaPay', 'Other income'];

// A place you paid (a shop, a café, an app): not a person, a fee, cash, or money the bank moved by itself.
const NOT_PLACES = new Set(['Sent via InstaPay', 'Received via InstaPay', 'Family', 'Wallet top-ups', 'Paid back by friends', 'Household payback', 'Cash', 'Bank Fees', 'Transfer']);
export const isPlace = (e: { type: string; counterparty?: string; source: string; category: string; merchant?: string; group?: string }) =>
  e.type === 'expense' && !e.counterparty && !e.group && e.merchant !== 'ATM withdrawal' && !['fee', 'inferred', 'derived'].includes(e.source) && !NOT_PLACES.has(e.category);
