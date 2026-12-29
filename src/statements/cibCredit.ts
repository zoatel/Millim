/**
 * CIB credit card statement (PDF → `pdftotext -layout`, or pdfLayout.ts in the browser).
 * Each monthly statement: header (Statement Date "Jul-26", Total Amount Due, ...), OPENING BALANCE,
 * lines "dd-mm  dd-mm  DESCRIPTION  amount [CR]" (transaction date, posting date), CLOSING BALANCE.
 * The closing balance includes installment principal not billed yet; "Total Amount Due" doesn't.
 * "CR" after a balance means the bank owes you (you paid more than you owed): a negative amount owed.
 *
 * Unlike the account's, these statements print no counts and no balance after each line: the opening balance and the
 * lines have to make the closing one, and lines that couldn't be read are noticed even when they cancel out.
 */
import { AMOUNT, DATE, linesOf, monthNumber, num, r2, readDate, said } from './text.ts';

export type CreditKind = 'purchase' | 'refund' | 'payment' | 'cash' | 'fx_fee' | 'card_fee' | 'fee_reversal' | 'stamp_duty' | 'insurance';

export interface CreditTxn {
  date: string;        // transaction date YYYY-MM-DD
  posted: string;      // posting date YYYY-MM-DD
  amount: number;      // + increases what you owe, − decreases it
  description: string;
  kind: CreditKind;
  statement: string;   // YYYY-MM of the statement it appears on
}

export interface CreditStatement {
  month: string;        // YYYY-MM
  opening: number;
  closing: number;
  amountDue: number;
  minimumDue: number;
  dueDate: string;
  txns: CreditTxn[];
  card?: string;        // last 4 digits
  limit?: number;
}
/** A statement that isn't whole, and why. */
export interface BrokenCredit { month?: string; why: string }

const CR = String.raw`(\s*CR\b|-(?![\w-]))?`, NUMBER = String.raw`(-?[\d,]*\d(?:\.\d{2})?|\.\d{2})`;
const owed = (amount: string, cr?: string) => (cr ? -Math.abs(num(amount)) : num(amount));
const balance = (word: string) => new RegExp(String.raw`^\s*([A-Za-z]{3,9})[-\s'](?:20)?(\d{2})\s+${word} BALANCE\s+(${AMOUNT})${CR}`, 'i');
const OPENING = balance('OPENING'), CLOSING = balance('CLOSING');
const DAY = String.raw`(\d{2})[-/](\d{2})(?:[-/](?:20)?\d{2})?`;
const ROW = new RegExp(String.raw`^\s*${DAY}\s+${DAY}\s+(\S.*?)\s+(${AMOUNT})${CR}\s*$`), ENDS_IN_MONEY = new RegExp(String.raw`(?<![\w.,-])(${AMOUNT})${CR}\s*$`);
const HEAD = {
  card: /Card Number\s*:?\s+[\d*Xx][\d*Xx -]*?(\d{4})(?!\d)/, limit: new RegExp(String.raw`(?<!Credit )Card Limit\s*:?\s+${NUMBER}`), dueDate: new RegExp(String.raw`Payment Due Date\s*:?\s+(${DATE})`),
  amountDue: new RegExp(String.raw`Total Amount Due\s*:?\s+${NUMBER}${CR}`), minimumDue: new RegExp(String.raw`Minimum Payment Due\s*:?\s+${NUMBER}${CR}`),
};

export const parseCibCreditStatement = (raw: string): CreditStatement[] => readCredit(raw).statements;

/** The whole statements in the text, and the ones with a part missing. Their figures are checked with checkCredit(). */
export function readCredit(raw: string): { statements: CreditStatement[]; broken: BrokenCredit[] } {
  const statements: CreditStatement[] = [], broken: BrokenCredit[] = [];
  let cur: CreditStatement | undefined, head: Partial<CreditStatement> = {}, unread: number[] = [], stray = false;
  const start = () => {                                 // a new statement, or the end of the file: what was left open?
    if (cur) broken.push({ month: cur.month, why: 'the end of the statement is missing' });
    if (stray) broken.push({ why: 'some lines have no opening balance above them' });
    cur = undefined; stray = false;
  };

  for (const line of linesOf(raw)) {
    let m: RegExpExecArray | null, heading = false;
    for (const [key, re] of Object.entries(HEAD)) if ((m = re.exec(line))) { head = { ...head, [key]: key === 'card' ? m[1] : key === 'dueDate' ? readDate(m[1]) ?? '' : owed(m[1], m[2]) }; heading = true; }
    if (heading) continue;

    if ((m = OPENING.exec(line)) && monthNumber(m[1])) {
      const month = `20${m[2]}-${monthNumber(m[1])}`;
      if (cur?.month === month) continue;               // the heading repeated on the statement's next page
      start();
      cur = { month, opening: owed(m[3], m[4]), closing: 0, txns: [], card: head.card, limit: head.limit, dueDate: head.dueDate ?? '',
        amountDue: Math.max(0, head.amountDue ?? 0), minimumDue: Math.max(0, head.minimumDue ?? 0) };
      // without it, everything owed would look like installments that aren't billed yet
      if (head.amountDue === undefined || (head.amountDue > 0 && !head.dueDate)) { broken.push({ month, why: 'the amount due and its date weren\'t found' }); cur = undefined; stray = false; }
      head = {}; unread = [];
    } else if ((m = CLOSING.exec(line)) && monthNumber(m[1])) {
      const month = `20${m[2]}-${monthNumber(m[1])}`;
      if (cur && cur.month !== month) start();          // the pages between two statements are missing
      stray = false; head = {};
      if (!cur) { if (broken.at(-1)?.month !== month) broken.push({ month, why: 'the start of the statement is missing' }); continue; }
      cur.closing = owed(m[3], m[4]);
      // lines that cancel out leave no trace in the balance
      if (unread.length > 1 && !r2(unread.reduce((t, x) => t + x, 0))) broken.push({ month, why: `${unread.length} lines couldn't be read` });
      else statements.push(cur);
      cur = undefined;
    } else if ((m = ROW.exec(line)) || ENDS_IN_MONEY.test(line)) {
      const [y, mo] = (cur?.month ?? '2000-12').split('-').map(Number);
      const iso = (d: string, on: string) => readDate(`${+on > mo ? y - 1 : y}-${on}-${d}`);   // December lines on a January statement
      const date = m && iso(m[1], m[2]), posted = m && iso(m[3], m[4]);
      if (!cur) { if (date) stray = true; continue; }
      if (!m || !date || !posted) {                      // "00-00  USD1,68  .00" is a note: what a purchase was in its own currency
        const n = ENDS_IN_MONEY.exec(line)!, amount = owed(n[1], n[2]);
        if (amount) unread.push(amount);
        continue;
      }
      const description = m[5].replace(/\s+/g, ' ').trim(), amount = owed(m[6], m[7]);
      if (amount) cur.txns.push({ date, posted, amount, description, kind: kindOf(description, amount < 0), statement: cur.month });
    }
  }
  start();
  return { statements, broken };
}

/** Does a card statement agree with its own balances? Lists what doesn't. */
export function checkCredit(s: CreditStatement): string[] {
  const total = r2(s.opening + s.txns.reduce((t, x) => t + x.amount, 0));
  return Math.abs(total - s.closing) < 0.005 ? [] : [`the lines end at ${said(total)}, the bank says ${said(s.closing)}`];
}

function kindOf(d: string, credit: boolean): CreditKind {
  if (/PAYMENT RECEIVED|Payment - Direct Debit/i.test(d) || (credit && /^payment\b/i.test(d))) return 'payment';
  if (/FOREIGN EXCHANGE FEES/i.test(d)) return 'fx_fee';
  // whole words only: a place can end in COFFEE. "Annual", "Reverse" and "Stamp Duty" are the bank's; the other fees are guesses
  const fee = /\b(?:annual|late(?: payment)?|over ?limit|cash advance|installments?) (?:fees?|charges?)\b|\bfee$|^(?:debit )?interest(?: charges?)?$|^finance charges?$/i.test(d);
  if (/^Reverse /i.test(d) && (fee || /INSURANCE FEE|Stamp Duty/i.test(d))) return 'fee_reversal';
  if (/INSURANCE FEE/i.test(d)) return 'insurance';
  if (/^Stamp Duty/i.test(d)) return 'stamp_duty';
  if (fee) return 'card_fee';
  if (/^(?:cash advance|atm (?:cash|withdrawal))\b/i.test(d)) return credit ? 'refund' : 'cash';
  return credit ? 'refund' : 'purchase';
}
