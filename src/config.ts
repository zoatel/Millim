/**
 * The app's setup: the bank, where you are, and your accounts. Stored in D1 (kv `config`), edited in
 * Settings → Accounts, and never written into the code. Everything that needs an account, a card number, a credit
 * limit, a card date, the time zone or the bank's name reads it from here.
 *
 * It's one user per install, so the Worker and the browser set it once (useConfig) and the pure ledger code reads
 * it (config(), accounts()), instead of passing it through every function.
 */
export interface Account {
  id: string;                    // stable key stored in entries, coverage and anchors: never changes once used
  kind: 'current' | 'credit';
  name: string;                  // full name, e.g. "CIB current account"
  short: string;                 // in lists, e.g. "Debit", "Credit card"
  numbers: string[];             // last 4 digits of the cards and the account number that belong to it
  creditLimit?: number;          // credit cards
  cycleStartDay?: number;        // credit cards: the day the statement cycle starts (it closes the day before)
  dueDay?: number;               // credit cards: the day the statement is due
  autopay?: 'full' | 'minimum';  // credit cards: what the bank takes by itself on the due day (unset: you pay it)
  yearlyFee?: { amount: number; month: number };   // credit cards: the card's fee, and the month it's charged (1 to 12)
}
/**
 * Someone else uses your card for shared shopping (e.g. a parent buys family groceries with it) and pays you back.
 * Those purchases aren't your spending: they're owed to you. Off until you turn it on.
 */
export interface HouseholdSetup {
  enabled: boolean;
  who: string;                   // who pays it back, as you'd say it: "parents", "family", "Mum"
  account?: string;              // the card they use (default: your credit card)
  categories: string[];          // what counts as shared shopping (default: Groceries)
  excludeApplePay: boolean;      // paid with your phone = you, not them
}
/** What the iPhone widget (and the Overview's Recent list) show. */
export interface WidgetSetup {
  showOwed: boolean;             // a line with what the household owes you
  incomeInRecent: boolean;       // salary, extra work and interest in Recent
}
/** The bank's charges that come without an SMS (found by matching balances). Defaults: CIB. */
export interface FeeProfile {
  instapay: { percent: number; min: number; max: number };   // InstaPay transfer fee
  otherBankAtm: number;          // withdrawing at another bank's ATM (your bank's own are free)
  foreignPercent: number;        // credit card charges billed by a foreign company, rounded down
  foreignMerchants: string[];    // words in the merchant's name that mean "foreign company"
  knownFees: { amount: number; name: string }[];             // account fees with a fixed amount
  cardInsurance: number;         // a monthly card charge near the start or end of the month (0: none)
}
/** How Millim names money that moved without an SMS. */
export interface GuessRules {
  depositFrom: number;           // a deposit this big or bigger needs your review
  salaryFromDay: number;         // ...and from this day of the month it's probably salary
  interestUpTo: number;          // a credit this small or smaller is interest
  smallCardFeeUnder: number;     // a card charge under this is a small bank fee (stamp duty, rounding)
}
/** When prices are fetched: the market's closing hour (local time). Its shares only on trading days (0 = Sunday). */
export interface PriceSetup { market: string; hour: number; days: number[] }
/** Sorting new places by itself (src/categorize/ai.ts). `ai`: ask the AI in the person's own Cloudflare account; only names are sent. */
export interface SortingSetup { ai: boolean }
export interface AppConfig {
  bank: string; timeZone: string; currency: string; accounts: Account[]; household: HouseholdSetup; widget: WidgetSetup;
  fees: FeeProfile; guess: GuessRules; prices: PriceSetup; sorting: SortingSetup;
}

/** A fresh install, before setup: no card numbers yet, so nothing is matched until the user enters them. */
export const DEFAULT_CONFIG: AppConfig = {
  bank: 'CIB', timeZone: 'Africa/Cairo', currency: 'EGP',
  accounts: [
    { id: 'current', kind: 'current', name: 'Current account', short: 'Debit', numbers: [] },
    { id: 'credit', kind: 'credit', name: 'Credit card', short: 'Credit card', numbers: [] },
  ],
  household: { enabled: false, who: 'family', categories: ['Groceries'], excludeApplePay: true },
  widget: { showOwed: false, incomeInRecent: false },
  // CIB's charges, Egypt's market: what most people with this bank will have
  fees: {
    instapay: { percent: 0.1, min: 0.5, max: 20 }, otherBankAtm: 5, foreignPercent: 3,
    foreignMerchants: ['apple.com', 'netflix', 'spotify', 'google', 'youtube', 'spaceship', 'ea swiss'],
    knownFees: [{ amount: 100, name: 'Minimum balance fee' }, { amount: 120, name: 'Quarterly administration fee' }],
    cardInsurance: 25,
  },
  guess: { depositFrom: 5000, salaryFromDay: 20, interestUpTo: 300, smallCardFeeUnder: 50 },
  prices: { market: 'EGX', hour: 15, days: [0, 1, 2, 3, 4] },
  sorting: { ai: true },
};

let current: AppConfig = DEFAULT_CONFIG;
export function useConfig(c: Partial<AppConfig> | null | undefined): AppConfig {
  current = { ...DEFAULT_CONFIG, ...(c ?? {}), accounts: c?.accounts?.length ? c.accounts : DEFAULT_CONFIG.accounts,
    household: { ...DEFAULT_CONFIG.household, ...(c?.household ?? {}) }, widget: { ...DEFAULT_CONFIG.widget, ...(c?.widget ?? {}) },
    fees: { ...DEFAULT_CONFIG.fees, ...(c?.fees ?? {}), instapay: { ...DEFAULT_CONFIG.fees.instapay, ...(c?.fees?.instapay ?? {}) } },
    guess: { ...DEFAULT_CONFIG.guess, ...(c?.guess ?? {}) }, prices: { ...DEFAULT_CONFIG.prices, ...(c?.prices ?? {}) }, sorting: { ...DEFAULT_CONFIG.sorting, ...(c?.sorting ?? {}) } };
  return current;
}
export const config = () => current;
export const accounts = () => current.accounts;
export const accountById = (id: string) => current.accounts.find(a => a.id === id);
export const accountOfKind = (kind: Account['kind']) => current.accounts.find(a => a.kind === kind);
/** Id of the first account of a kind (the ledger has one of each today). */
export const idOf = (kind: Account['kind']) => accountOfKind(kind)?.id ?? kind;
/** "Debit ••1234": the short name and the first number. */
export const accountLabel = (id: string) => { const a = accountById(id); return a ? (a.numbers[0] ? `${a.short} ••${a.numbers[0]}` : a.short) : id; };
export const accountShort = (id: string) => accountById(id)?.short ?? id;

export const household = () => current.household;
/** "Owed by parents" — the household's name as you set it, mid-sentence. */
export const owedBy = () => `owed by ${current.household.who.trim() || 'family'}`;
/** Sentence start: "Owed by parents". */
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Your currency ("EGP"): amounts in it are your spending; anything else is foreign. */
export const cur = () => current.currency;

/** Accounts in use: the ones with card or account digits. Someone with no credit card leaves it empty. */
export const inUse = () => current.accounts.filter(a => a.numbers.length > 0);
export const hasCard = () => inUse().some(a => a.kind === 'credit');
/** Set up at all: a new install has no digits, so no message can be matched. */
export const isSetUp = (c: AppConfig = current) => c.accounts.some(a => a.numbers.length > 0);
