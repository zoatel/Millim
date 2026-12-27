/**
 * CIB current-account statement (PDF → text laid out in columns: `pdftotext -layout`, or pdfLayout.ts in the browser).
 *
 * A file holds one or more periods (usually months). Each has a header (Date, Account Number, IBAN…), an OPENING
 * BALANCE, the transactions, a CLOSING BALANCE and a line of totals. A transaction starts on a line with its date;
 * indented lines below it carry the place, the payee and the purpose, sometimes across a page break.
 *
 * Nothing is taken on trust: every period is checked against the bank's own figures (checkPeriod). Which column an
 * amount is in decides whether it's money in or out, and the usual column positions are only a first try: if the figures
 * don't add up, other splits of the columns are tried, and one is accepted only when it makes everything add up.
 */
import { FEES } from '../ledger/fees.ts';

export type DebitKind =
  | 'card_purchase' | 'instapay_out' | 'instapay_purchase' | 'instapay_in' | 'refund'
  | 'atm_withdrawal' | 'cash_deposit' | 'salary' | 'interest' | 'bank_fee' | 'card_payment'
  | 'other_in' | 'unknown';

export interface DebitTxn {
  date: string;            // YYYY-MM-DD
  amount: number;          // + money in, − money out (bank's figure, fees included)
  balance?: number;        // running balance printed on this line, if any
  description: string;     // full text, continuation lines joined
  ref?: string;            // FT… reference
  kind: DebitKind;
  merchant?: string;       // card purchases, P2M, ATM
  counterparty?: string;   // InstaPay payee / payer
  purpose?: string;        // InstaPay purpose text ("Living Expenses")
  fee?: number;            // InstaPay fee included in `amount`
  card?: string;
}

export interface MonthSummary { closing: number; opening: number; debitCount: number; debits: number; creditCount: number; credits: number }

/** One period of a statement, from the day after `from` up to `until`. */
export interface DebitPeriod {
  from: string;            // date of the opening balance (the last day before the period)
  until: string;           // the statement's date (its last day)
  opening: number;
  closing?: number;
  txns: DebitTxn[];
  summary?: MonthSummary;
}
export interface DebitInfo { account?: string; iban?: string; currency?: string }
export interface DebitStatement { txns: DebitTxn[]; summaries: MonthSummary[]; opening?: number; periods: DebitPeriod[]; info: DebitInfo }

const MONTHS: Record<string, string> = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
const toIso = (d: string) => `20${d.slice(5, 7)}-${MONTHS[d.slice(2, 5)]}-${d.slice(0, 2)}`;
const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (s: string) => Number(s.replace(/,/g, ''));
const MONEY = String.raw`-?[\d,]*\.\d{2}`;
/** "1,200.00 CR" is yours, "1,200.00 DR" is owed to the bank (overdrawn). */
const signed = (s: string, side?: string) => (side === 'DR' ? -Math.abs(num(s)) : num(s));
const AMOUNT = /(?<![\w\\.,-])(-?[\d,]*\d\.\d{2})(?:\s*(CR|DR))?(?!\w)/g;
const DATE_LINE = /^\s{1,8}(\d{2}[A-Z]{3}\d{2})(?:\s+(\d{2}[A-Z]{3}\d{2}))?\s{2,}(.*)$/;
const SUMMARY = new RegExp(String.raw`^\s+(${MONEY})\s*(CR|DR)\s+(\d+)\s+(${MONEY})\s+(\d+)\s+(${MONEY})\s+(${MONEY})\s*(CR|DR)`);
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C]/g;

/** Where the columns end: debits up to `debit`, credits up to `credit`, the running balance further right. */
interface Cuts { debit: number; credit: number }
const USUAL: Cuts = { debit: 112, credit: 140 };
/** Amounts before this column belong to the description, not to a money column. */
const TEXT_ENDS = 72;

export function parseCibDebitStatement(raw: string): DebitStatement {
  const lines = raw.replace(INVISIBLE, '').split('\n');
  let { periods, ends } = readPeriods(lines, USUAL);
  let wrong = faults(periods);
  if (wrong) for (const cuts of splits(ends)) {
    const other = readPeriods(lines, cuts).periods, w = faults(other);
    if (w < wrong) { periods = other; wrong = w; }
    if (!wrong) break;
  }
  const head = (re: RegExp) => { for (const l of lines) { const m = re.exec(l); if (m) return m[1].trim(); } };
  const iban = head(/IBAN\s+(EG[\d ]{27,34})/)?.replace(/\s/g, '');
  return {
    txns: periods.flatMap(p => p.txns), summaries: periods.flatMap(p => p.summary ?? []), opening: periods[0]?.opening, periods,
    info: { account: head(/Account Number\s+(\d{6,})/), iban, currency: head(/Currency\s+([A-Z]{3})\b/) },
  };
}

const total = (what: string, found: number, sum: number, count: number, bank: number) => found !== count
  ? `${found} ${what}${found === 1 ? '' : 's'} found, the bank lists ${count}` : `the ${what}s come to ${sum.toFixed(2)}, the bank says ${bank.toFixed(2)}`;
/** Does a period agree with the bank's own figures? Lists what doesn't. */
export function checkPeriod(p: DebitPeriod): string[] {
  const wrong: string[] = [];
  let bal = p.opening, breaks = 0;
  for (const t of p.txns) {
    bal = r2(bal + t.amount);
    if (t.balance !== undefined) { if (Math.abs(bal - t.balance) > 0.005) breaks++; bal = t.balance; }
  }
  if (breaks) wrong.push(`${breaks} ${breaks === 1 ? 'balance doesn\'t' : 'balances don\'t'} add up`);
  const closing = p.closing ?? p.summary?.closing;
  if (closing === undefined) wrong.push('the end of the statement is missing');
  else if (Math.abs(bal - closing) > 0.005) wrong.push(`the lines end at ${bal.toFixed(2)}, the bank says ${closing.toFixed(2)}`);
  if (p.summary) {
    const out = p.txns.filter(t => t.amount < 0), inn = p.txns.filter(t => t.amount > 0), sum = (l: DebitTxn[]) => r2(l.reduce((t, x) => t + Math.abs(x.amount), 0));
    if (out.length !== p.summary.debitCount || Math.abs(sum(out) - p.summary.debits) > 0.005) wrong.push(total('payment', out.length, sum(out), p.summary.debitCount, p.summary.debits));
    if (inn.length !== p.summary.creditCount || Math.abs(sum(inn) - p.summary.credits) > 0.005) wrong.push(total('deposit', inn.length, sum(inn), p.summary.creditCount, p.summary.credits));
  }
  return wrong;
}
const faults = (periods: DebitPeriod[]) => periods.reduce((t, p) => t + checkPeriod(p).length, 0) + (periods.length ? 0 : 1);

/** Other ways to split the amounts into debit | credit | balance: between any two groups of right-hand edges. */
function splits(ends: number[]): Cuts[] {
  const sorted = [...new Set(ends)].sort((a, b) => a - b), gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] >= 4) gaps.push((sorted[i] + sorted[i - 1]) / 2);
  const out: Cuts[] = [];
  for (let i = 0; i < gaps.length && i < 8; i++) for (let j = i; j < gaps.length && j < 8; j++) out.push({ debit: gaps[i], credit: gaps[j] });
  if (gaps.length) out.push({ debit: 0, credit: gaps[0] }, { debit: gaps[0], credit: gaps[0] });
  return out;
}

function readPeriods(lines: string[], cuts: Cuts): { periods: DebitPeriod[]; ends: number[] } {
  const periods: DebitPeriod[] = [], ends: number[] = [];
  let period: DebitPeriod | undefined, cur: (DebitTxn & { parts: string[] }) | undefined, stated = '';
  const flush = () => { if (cur) { finish(cur); period!.txns.push(cur); cur = undefined; } };

  for (const line of lines) {
    const h = /^\s+Date\s+(\d{2}[A-Z]{3}\d{2})\b/.exec(line);
    if (h) { stated = toIso(h[1]); continue; }
    const s = SUMMARY.exec(line);
    if (s) {
      flush();
      if (period) { period.summary = { opening: signed(s[1], s[2]), debitCount: +s[3], debits: num(s[4]), creditCount: +s[5], credits: num(s[6]), closing: signed(s[7], s[8]) }; period.closing ??= period.summary.closing; }
      continue;
    }
    const closing = /CLOSING BALANCE/.test(line);
    if (closing) { flush(); const m = [...line.matchAll(AMOUNT)].at(-1); if (period && m) period.closing = signed(m[1], m[2]); continue; }

    const d = DATE_LINE.exec(line);
    if (d) {
      flush();
      const rest = d[3];
      if (/OPENING BALANCE/.test(rest)) {
        const m = [...rest.matchAll(AMOUNT)].at(-1), from = toIso(d[1]);
        // the same opening line again (a page printed twice, or the header repeated) isn't a new period
        if (!m || (period && period.from === from && !period.txns.length)) continue;
        periods.push(period = { from, until: stated, opening: signed(m[1], m[2]), txns: [] });
        continue;
      }
      if (!period) continue; // nothing counts before an opening balance: there'd be no way to check it
      let debit = 0, credit = 0, balance: number | undefined, text = line;
      for (const m of line.matchAll(AMOUNT)) {
        const end = m.index! + m[1].length;
        if (end <= TEXT_ENDS) continue; // an amount inside the description
        ends.push(end);
        text = text.slice(0, m.index!) + ' '.repeat(m[0].length) + text.slice(m.index! + m[0].length);
        if (end <= cuts.debit) debit = num(m[1]); else if (end <= cuts.credit) credit = num(m[1]); else balance = signed(m[1], m[2]);
      }
      cur = { date: toIso(d[1]), amount: r2(credit - debit), balance, description: '', kind: 'unknown', parts: [text.slice(line.length - rest.length).trim()] };
      continue;
    }
    // Continuation lines are deeply indented; headers, footers and addresses are not.
    const indent = line.length - line.trimStart().length;
    if (cur && indent >= 30 && indent < TEXT_ENDS && line.trim()) cur.parts.push(line.trim());
  }
  flush();
  for (const p of periods) if (!p.until || p.until < (p.txns.at(-1)?.date ?? p.from)) p.until = p.txns.at(-1)?.date ?? p.from;
  return { periods, ends };
}

function finish(t: DebitTxn & { parts: string[] }) {
  const text = t.parts.join(' ').replace(/\s+/g, ' ').trim();
  delete (t as Partial<typeof t>).parts;
  t.description = text;
  t.ref = text.match(/FT\w+/)?.[0];
  const after = (re: RegExp) => text.match(re)?.[1]?.trim();
  const card = text.match(/With\s*Card\s*-\s*\d{12}(\d{4})/i);
  if (card) t.card = card[1];

  if (/^POS PURCHASE/.test(text)) {
    t.kind = 'card_purchase';
    t.merchant = after(/\\\w+\s+(.+?)\s*(?:EG)?\s*Purchase\s*With/i);
  } else if (/^IPN P2M Refund/.test(text)) {
    t.kind = 'refund'; t.merchant = 'InstaPay refund';
  } else if (/^IPN P2M Outward/.test(text)) {
    t.kind = 'instapay_purchase'; t.merchant = after(/Payee\s*Name:\s*(.+?)\s*Payer/i);
  } else if (/^IPN Outward/.test(text)) {
    // CIB puts card purchases paid through IPN (e.g. Shipblu) here too
    if (/Purchase\s*With\s*Card/i.test(text)) { t.kind = 'card_purchase'; t.merchant = after(/\\\w+\s+Payee\s+(.+?)\s*(?:EG)?\s*Purchase/i); return; }
    t.kind = 'instapay_out';
    t.counterparty = after(/Payee\s*Name:\s*(.+?)\s*Payer\s*Name:/i);
    // the purpose is the phrase after the payer's name ("Living Expenses"); found by its words, so no name is needed
    t.purpose = after(/(Living\s*Exp\w*.*)$/i) || undefined;
    t.fee = instapayFeeIncluded(-t.amount);
  } else if (/^IPN Inward/.test(text)) {
    t.kind = 'instapay_in';
    t.counterparty = after(/Payer\s*Name:\s*(.+?)\s*(?:Living|Payee|$)/i);
    t.purpose = after(/(Living\s*Exp\w*.*)$/i);
  } else if (/^ATM WITHDRAWAL/.test(text)) {
    t.kind = 'atm_withdrawal'; t.merchant = after(/\\\w+\s+(.+?)\s*(?:ATM ID|CARD#|$)/i);
  } else if (/^ATM DEPOSIT/.test(text)) {
    t.kind = 'cash_deposit'; t.merchant = after(/\\\w+\s+(.+?)\s*(?:ATM ID|$)/i);
  } else if (t.amount > 0 && /\b(?:SALARY|PAYROLL)\b|DUES OF/i.test(text)) {
    t.kind = 'salary'; t.purpose = after(/((?:SALARY|DUES OF)\s+[A-Z]+\s+\d{4})/i);
  } else if (/Credit Interest/i.test(text) && t.amount > 0) {
    t.kind = 'interest';
  } else if (/ATM OFF US FEES/i.test(text)) {
    t.kind = 'bank_fee'; t.merchant = 'ATM fee';
  } else if (/^Fees Account Transfer/i.test(text)) {
    t.kind = 'bank_fee';
    t.merchant = /Minimum Balance/i.test(text) ? 'Minimum balance fee' : /Quarterly/i.test(text) ? 'Quarterly administration fee' : 'Account fee';
  } else if (/Settlement of My Credit Card|MASTER DIR PAYMENT/i.test(text)) {
    t.kind = 'card_payment';
  } else if (/^Inward ACH/i.test(text)) {
    t.kind = 'other_in';
  }
}

/** The bank's wording without its reference numbers, for a kind of line that isn't known yet: every "Cheque Deposit" gets one name. */
export function plainDescription(text: string): string {
  const s = text.replace(/\bFT\w+(?:\\\w+)?/g, ' ').replace(/\b(?=\w*\d)\w{6,}\b/g, ' ').replace(/[\s\-#:/\\]+/g, ' ').trim().slice(0, 40).trim();
  return s ? s.toLowerCase().replace(/^\p{L}/u, c => c.toUpperCase()) : 'Unnamed transaction';
}

/** Statement shows transfer + fee as one amount: find the fee inside it. */
function instapayFeeIncluded(total: number): number {
  for (let a = Math.floor((total - 20) * 100); a <= Math.round((total - 0.5) * 100); a++) {
    const amt = a / 100;
    if (Math.abs(amt + FEES.instapay(amt) - total) < 0.005) return Math.round((total - amt) * 100) / 100;
  }
  return 0;
}
