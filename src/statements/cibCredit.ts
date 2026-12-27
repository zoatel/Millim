/**
 * CIB credit card statement (PDF → `pdftotext -layout`).
 * Each monthly statement: header (Statement Date "Jul-26", Total Amount Due, ...), OPENING BALANCE,
 * lines "dd-mm  dd-mm  DESCRIPTION  amount [CR]" (transaction date, posting date), CLOSING BALANCE.
 * The closing balance includes installment principal not billed yet; "Total Amount Due" doesn't.
 * "CR" after a balance means the bank owes you (you paid more than you owed): a negative amount owed.
 */

export type CreditKind = 'purchase' | 'refund' | 'payment' | 'fx_fee' | 'card_fee' | 'fee_reversal' | 'stamp_duty' | 'insurance';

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

const MON: Record<string, string> = { Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06', Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12' };
const num = (s: string) => Number(s.replace(/,/g, ''));

const owed = (amount: string, cr?: string) => (cr ? -num(amount) : num(amount));

export function parseCibCreditStatement(raw: string): CreditStatement[] {
  const lines = raw.replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C]/g, '').split('\n');
  const out: CreditStatement[] = [];
  let cur: CreditStatement | undefined;
  let head: Partial<CreditStatement> = {};

  const iso = (ddmm: string) => {
    const [d, m] = ddmm.split('-');
    const [sy, sm] = cur!.month.split('-').map(Number);
    const y = Number(m) > sm ? sy - 1 : sy; // December lines on a January statement
    return `${y}-${m}-${d}`;
  };

  for (const line of lines) {
    let m: RegExpMatchArray | null;
    if ((m = line.match(/Card Number\s+[\d*]{4}[\d* ]*?(\d{4})(?!\d)/))) head.card = m[1];
    else if ((m = line.match(/(?<!Credit )Card Limit\s+([\d,.]+)/))) head.limit = num(m[1]);
    else if ((m = line.match(/Total Amount Due\s+([\d,.]+)/))) head.amountDue = num(m[1]);
    else if ((m = line.match(/Minimum Payment Due\s+([\d,.]+)/))) head.minimumDue = num(m[1]);
    else if ((m = line.match(/Payment Due Date\s+(\d{4}-\d{2}-\d{2})/))) head.dueDate = m[1];
    else if ((m = line.match(/^\s+(\w{3})-(\d{2})\s+OPENING BALANCE\s+([\d,]*\.\d{2})(\s*CR)?/))) {
      const month = `20${m[2]}-${MON[m[1]]}`;
      if (cur?.month === month) continue; // the heading repeated on the statement's next page
      cur = { month, opening: owed(m[3], m[4]), closing: 0, amountDue: 0, minimumDue: 0, dueDate: '', txns: [], ...head };
    } else if (cur && (m = line.match(/^\s+\w{3}-\d{2}\s+CLOSING BALANCE\s+([\d,]*\.\d{2})(\s*CR)?/))) {
      cur.closing = owed(m[1], m[2]); out.push(cur); cur = undefined; head = {};
    } else if (cur && (m = line.match(/^\s+(\d{2}-\d{2})\s+(\d{2}-\d{2})\s+(.+?)\s{2,}([\d,]*\.\d{2})(\s*CR)?\s*$/))) {
      if (m[1] === '00-00') continue; // "USD1,68  .00" — original-currency note
      const description = m[3].replace(/\s+/g, ' ').trim();
      const credit = !!m[5];
      cur.txns.push({ date: iso(m[1]), posted: iso(m[2]), amount: credit ? -num(m[4]) : num(m[4]), description, kind: kindOf(description, credit), statement: cur.month });
    }
  }
  return out;
}

/** Does a card statement agree with its own balances? Lists what doesn't. */
export function checkCredit(s: CreditStatement): string[] {
  const total = Math.round((s.opening + s.txns.reduce((t, x) => t + x.amount, 0)) * 100) / 100;
  return Math.abs(total - s.closing) < 0.01 ? [] : [`the lines end at ${total.toFixed(2)}, the bank says ${s.closing.toFixed(2)}`];
}

function kindOf(d: string, credit: boolean): CreditKind {
  if (/PAYMENT RECEIVED|Payment - Direct Debit/i.test(d) || (credit && /^payment\b/i.test(d))) return 'payment';
  if (/FOREIGN EXCHANGE FEES/i.test(d)) return 'fx_fee';
  if (/^Reverse /i.test(d)) return 'fee_reversal';
  if (/Annual fee|Late fee|fee$/i.test(d) && !/INSURANCE/i.test(d)) return 'card_fee';
  if (/INSURANCE FEE/i.test(d)) return 'insurance';
  if (/Stamp Duty/i.test(d)) return 'stamp_duty';
  return credit ? 'refund' : 'purchase';
}
