/**
 * Fees the bank takes without sending an SMS, found by reconciling SMS balances. The amounts come from the setup's
 * fee profile (config().fees; the defaults are CIB's), never from the code.
 */
import { config } from '../config.ts';

export const FEES = {
  /** InstaPay transfer: a percentage of the amount, rounded up to the piastre, between a minimum and a maximum. */
  instapay: (amount: number) => { const f = config().fees.instapay; return Math.min(f.max, Math.max(f.min, Math.ceil(amount * f.percent - 1e-6) / 100)); },
  /** Withdrawal from another bank's ATM. Your own bank's ATMs (their name starts with the bank's) are free. */
  atm: (atmName: string) => (ownAtm(atmName) ? 0 : config().fees.otherBankAtm),
  /** Credit card charge billed by a foreign company (even in your currency): a percentage, rounded down to the piastre. */
  fx: (merchant: string, amount: number) => (isForeign(merchant) ? fxOf(amount) : 0),
};

export const fxOf = (amount: number) => Math.floor(amount * config().fees.foreignPercent + 1e-6) / 100;
export const isForeign = (name: string) => { const n = name.toLowerCase(); return config().fees.foreignMerchants.some(m => m && n.includes(m.toLowerCase())); };
const ownAtm = (name: string) => { const n = name.trim().toUpperCase(), b = config().bank.trim().toUpperCase(); return !!b && (n === b || n.startsWith(`${b} `)); };

/** The note on a foreign-exchange fee: "3% on Netflix". Read back with fxNoteName (any percentage). */
export const fxNote = (name: string) => `${config().fees.foreignPercent}% on ${name}`;
export const fxNoteName = (note?: string) => note?.match(/^[\d.]+% on (.+)$/)?.[1];
