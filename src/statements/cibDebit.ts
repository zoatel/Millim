/**
 * CIB current-account statement (PDF → text laid out in columns: `pdftotext -layout`, or pdfLayout.ts in the browser).
 *
 * A file holds one or more periods (usually months). Each has a header (Date, Account Number, IBAN…) on every page, an
 * OPENING BALANCE, the transactions, a CLOSING BALANCE and a line of totals. A transaction starts on a line with its
 * date; indented lines below it carry the place, the payee and the purpose, sometimes across a page break.
 *
 * Nothing is taken on trust: every period is checked against the bank's own figures (checkPeriod). Which column an
 * amount is in decides whether it's money in or out, and the usual column positions are only a first try: if a period's
 * figures don't add up, other splits of its columns are tried, and one is accepted only when it makes everything add up.
 *
 * Only one person's statements have been seen. What else is allowed for (other column positions, other ways to write a
 * date, an overdrawn balance, several accounts in one file…) is a guess about other people's, and safe for that reason.
 */
import { config } from '../config.ts';
import { FEES } from '../ledger/fees.ts';
import { AMOUNT, DATE, dayAfter, linesOf, num, r2, readDate, said, SIDE, signed } from './text.ts';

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
  info?: DebitInfo;        // whose account it is: a file can hold several
  zeros?: number;          // lines with no money in them ("0.00"): left out, but the bank may count them
}
export interface DebitInfo { account?: string; iban?: string; currency?: string }
/** `stray`: the months of lines with no opening balance above them (a page is missing), so nothing can check them. */
export interface DebitStatement { txns: DebitTxn[]; summaries: MonthSummary[]; opening?: number; periods: DebitPeriod[]; info: DebitInfo; stray: string[] }

const MONEY = new RegExp(String.raw`(?<![\w\\.,-])(${AMOUNT})${SIDE}(?![\w]|[.,]\d)`, 'g');
const DATED = new RegExp(String.raw`^(\s{0,30})(${DATE})(?:\s+(${DATE}))?(?=\s|$)(.*)$`);
const OPENING = /OPENING BALANCE|الرصيد الافتتاح[يى]/i, CLOSING = /CLOSING BALANCE|الرصيد الختام[يى]/i;
/** The balance carried from one page to the next: nothing happened. */
const CARRIED = /\b(?:BROUGHT|CARRIED) FORWARD\b|\bBALANCE [BC]\/F\b/i;
const SUMMARY = new RegExp(String.raw`^\s*(${AMOUNT})${SIDE}\s+(\d+)\s+(${AMOUNT})\s+(\d+)\s+(${AMOUNT})\s+(${AMOUNT})${SIDE}\s*$`);
const HEAD = { until: new RegExp(String.raw`^\s*(?:Statement\s+)?Date\s*:?\s+(${DATE})`, 'i'), account: /Account (?:Number|No\.?)\s*:?\s*(\d[\d -]{4,}\d)/i, iban: /IBAN\s*:?\s*(EG[\d ]{27,34})/, currency: /Currency\s*:?\s+([A-Z]{3})\b/ };

/** Where the columns end: debits up to `debit`, credits up to `credit`, the running balance further right. */
interface Cuts { debit: number; credit: number }
const USUAL: Cuts = { debit: 112, credit: 140 };
/** The description column starts under the words OPENING BALANCE, and is this wide: an amount in it is part of a name. */
const TEXT_WIDTH = 39;

interface Money { text: string; side?: string; end: number }
interface Row { date: string; money: Money[]; parts: string[] }
interface Draft { from?: string; stated?: string; opening: number; at: number; closing?: number; closed?: boolean; summary?: MonthSummary; info: DebitInfo; rows: Row[] }

export function parseCibDebitStatement(raw: string): DebitStatement {
  const { drafts, stray, info } = readDrafts(linesOf(raw));
  const known: Cuts[] = [];                             // unusual columns that made one month add up: the file's other months have them too
  let periods = drafts.map(d => solve(d, known));
  if (known.length) periods = drafts.map(d => solve(d, known));
  return { txns: periods.flatMap(p => p.txns), summaries: periods.flatMap(p => p.summary ?? []), opening: periods[0]?.opening, periods, info, stray };
}

/** The amounts at the end of a line, and the line without them. An amount with a word after it belongs to a name ("SHOP 12.50 STORE"). */
function moneyOf(line: string, textEnds: number): { money: Money[]; text: string } {
  const money: Money[] = [];
  let text = line.trimEnd();
  for (const m of [...text.matchAll(MONEY)].reverse()) {
    const end = m.index + m[1].length;
    if (m.index + m[0].length !== text.length || (end <= textEnds && !/(?:^|\s)\s$/.test(text.slice(0, m.index)))) break;
    money.unshift({ text: m[1], side: m[2] ?? m[3], end }); text = text.slice(0, m.index).trimEnd();
  }
  return { money, text };
}

/** One pass over the text: what belongs to which period, before deciding which column is which. */
function readDrafts(lines: string[]): { drafts: Draft[]; stray: string[]; info: DebitInfo } {
  const drafts: Draft[] = [], stray = new Set<string>();
  let head: DebitInfo & { until?: string } = {}, first: DebitInfo | undefined, p: Draft | undefined, row: Row | undefined, margin = 4;
  // a page of another month or account with no opening balance before it: the pages between are missing
  const here = () => { if (p && (p.stated !== head.until || p.info.account !== head.account)) p = row = undefined; return p; };

  for (const line of lines) {
    if (!line.trim() || CARRIED.test(line)) continue;
    const indent = line.search(/\S/), at = p?.at ?? 33;
    const d = DATED.exec(line), date = d && Math.abs(indent - margin) < 6 ? readDate(d[2]) : undefined;
    // the heading of a page is beside the description column, never in it ("Transfer to Account Number…" is a description)
    let heading = false;
    if (!date && (indent < at - 6 || indent >= at + TEXT_WIDTH)) for (const [key, re] of Object.entries(HEAD)) { const m = re.exec(line); if (m) { head = { ...head, [key]: key === 'until' ? readDate(m[1]) : m[1].replace(/[\s-]/g, '') }; heading = true; } }
    if (heading) continue;

    // a card statement in the same file: its opening and closing lines start with a month ("Jul-26"), and cibCredit.ts reads them
    if (/^\s*[A-Za-z]{3,9}[-\s'](?:20)?\d{2}\s+(?:OPENING|CLOSING) BALANCE/i.test(line)) { p = row = undefined; continue; }
    const open = OPENING.exec(line);
    if (open) {
      const [m] = line.slice(open.index).matchAll(MONEY), from = readDate(d?.[2] ?? '');
      if (!m) continue;
      const opening = signed(m[1], m[2] ?? m[3]), info = { account: head.account, iban: head.iban, currency: head.currency };
      first ??= info;
      // the same opening line again (the heading repeated) isn't a new period
      if (here() && !p!.rows.length && !p!.closed && p!.from === from) continue;
      if (from) margin = indent;
      drafts.push(p = { from, stated: head.until, opening, at: open.index, info, rows: [] }); row = undefined;
      continue;
    }
    const total = SUMMARY.exec(line);
    if (total) {
      if (here()) { p!.summary = { opening: signed(total[1], total[2] ?? total[3]), debitCount: +total[4], debits: num(total[5]), creditCount: +total[6], credits: num(total[7]), closing: signed(total[8], total[9] ?? total[10]) }; p!.closing ??= p!.summary.closing; p!.closed = true; }
      row = undefined; continue;
    }
    const close = CLOSING.exec(line);
    if (close) {
      const [m] = line.slice(close.index).matchAll(MONEY);
      if (m && here()) { p!.closing = signed(m[1], m[2] ?? m[3]); p!.closed = true; }
      row = undefined; continue;
    }

    if (d && date) {
      const { money, text } = moneyOf(line, at + TEXT_WIDTH);
      if (!here() || (p!.closed && p!.rows.length)) { if (money.length) stray.add(date.slice(0, 7)); row = undefined; continue; }
      p!.closed = false;
      p!.rows.push(row = { date, money, parts: [text.slice(line.length - d[4].length).trim()] });
      continue;
    }
    // Lines that go on with a transaction are indented like its description; headers, footers and addresses are not.
    if (!row || indent < at - 6) continue;
    const { money, text } = moneyOf(line, at + TEXT_WIDTH);
    if (money.length && !row.money.length) { row.money = money; if (text.trim()) row.parts.push(text.trim()); }   // the amount on the last line of the description
    else if (indent < at + TEXT_WIDTH) row.parts.push(line.trim());
  }
  return { drafts, stray: [...stray].sort(), info: first ?? {} };
}

/** Decide which column is which, and check the period with it. */
function solve(d: Draft, known: Cuts[]): DebitPeriod {
  const last = d.rows.reduce((t, r) => (r.date > t ? r.date : t), '');
  const until = [d.stated ?? '', last].sort().at(-1)! || d.from || '';
  // an opening balance dated the 1st is the balance that day began with, so the 1st is part of the period
  const from = d.from ? (d.from.endsWith('-01') ? dayAfter(d.from, -1) : d.from) : d.rows.length ? dayAfter(d.rows.map(r => r.date).sort()[0], -1) : until;
  const build = (cuts: Cuts): DebitPeriod => {
    const txns: DebitTxn[] = []; let zeros = 0;
    for (const r of d.rows) {
      let amount = 0, balance: number | undefined;
      for (const [i, m] of r.money.entries()) {
        // a line has one balance, its last figure: anything before it is money, and never dropped without a trace
        if (m.end > cuts.credit && i === r.money.length - 1) balance = signed(m.text, m.side);
        else amount += m.end <= cuts.debit ? -Math.abs(num(m.text)) : signed(m.text, m.side);
      }
      txns.push({ date: r.date, amount: r2(amount), balance, description: '', kind: 'unknown' });
      if (!txns.at(-1)!.amount) zeros++;
    }
    return { from, until, opening: d.opening, closing: d.closing, txns, summary: d.summary, info: d.info, ...(zeros ? { zeros } : {}) };
  };
  let best = build(USUAL), wrong = checkPeriod(best).length;
  if (wrong) for (const cuts of [...known, ...splits(d.rows.flatMap(r => r.money.map(m => m.end)))]) {
    const other = build(cuts), w = checkPeriod(other).length;
    if (w < wrong && (w || known.includes(cuts) || proven(other, cuts, d.rows))) { best = other; wrong = w; }
    if (!wrong) { if (!known.includes(cuts)) known.push(cuts); break; }
  }
  best.txns.forEach((t, i) => finish(t, d.rows[i].parts));
  best.txns = best.txns.filter(t => t.amount);          // "balance brought forward" and the like
  return best;
}

/**
 * Without the bank's totals, unusual columns need more proof than the balances: a missing line and a wrong side can
 * cancel out. Each side has one column (its amounts end at the same place), and balances agree with it more than once.
 */
function proven(p: DebitPeriod, cuts: Cuts, rows: Row[]): boolean {
  if (p.summary) return true;
  const seen = [new Set<number>(), new Set<number>()], ends: number[][] = [[], []]; let stretch = 0;
  rows.forEach((r, i) => {
    for (const m of r.money) if (num(m.text) && m.end <= cuts.credit) { const side = m.end <= cuts.debit ? 0 : 1; seen[side].add(stretch); ends[side].push(m.end); }
    if (p.txns[i].balance !== undefined) stretch++;
  });
  return seen.every(s => s.size !== 1) && ends.every(e => !e.length || Math.max(...e) - Math.min(...e) < 4);
}

const total = (what: string, found: number, sum: number, count: number, bank: number) => found !== count
  ? `${found} ${what}${found === 1 ? '' : 's'} found, the bank lists ${count}` : `the ${what}s come to ${said(sum)}, the bank says ${said(bank)}`;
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
  else if (Math.abs(bal - closing) > 0.005) wrong.push(`the lines end at ${said(bal)}, the bank says ${said(closing)}`);
  const s = p.summary;
  if (s) {
    if (Math.abs(s.opening - p.opening) > 0.005) wrong.push(`it opens at ${said(p.opening)}, its totals say ${said(s.opening)}`);
    if (closing !== undefined && Math.abs(s.closing - closing) > 0.005) wrong.push(`it closes at ${said(closing)}, its totals say ${said(s.closing)}`);
    const out = p.txns.filter(t => t.amount < 0), inn = p.txns.filter(t => t.amount > 0), sum = (l: DebitTxn[]) => r2(l.reduce((t, x) => t + Math.abs(x.amount), 0));
    const off = (list: DebitTxn[], count: number, bank: number) => list.length > count || list.length + (p.zeros ?? 0) < count || Math.abs(sum(list) - bank) > 0.005;
    if (off(out, s.debitCount, s.debits)) wrong.push(total('payment', out.length, sum(out), s.debitCount, s.debits));
    if (off(inn, s.creditCount, s.credits)) wrong.push(total('deposit', inn.length, sum(inn), s.creditCount, s.credits));
  }
  return wrong;
}

/** Other ways to split the amounts into debit | credit | balance: between any two groups of right-hand edges. */
function splits(ends: number[]): Cuts[] {
  const sorted = [...new Set(ends)].sort((a, b) => a - b), gaps: number[] = [];
  for (let i = 1; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] >= 4) gaps.push((sorted[i] + sorted[i - 1]) / 2);
  const out: Cuts[] = [];
  for (let i = 0; i < gaps.length && i < 8; i++) for (let j = i; j < gaps.length && j < 8; j++) out.push({ debit: gaps[i], credit: gaps[j] });
  if (gaps.length) out.push({ debit: 0, credit: gaps[0] }, { debit: gaps[0], credit: gaps[0] });
  return out;
}

/**
 * InstaPay prints the name (cut to 23 letters) and what the transfer is for right after it, with nothing between them.
 * The purpose starts at one of its words; after a name of exactly 23 letters it can be anything. Seen: Living Expenses,
 * Donations, نفقات المعيشة, مصاريف المعيشة. The rest are the obvious others, in the same style (names are in capitals).
 */
const PURPOSE = /\s+-?\s*(?=(?:Living|Donation|Rent|Loan|Gift|Education|Tuition|Medical|Family|Personal|Saving|Investment|Bill|Purchase|Salary)s?(?:\s|$)|نفقات|مصاريف|تبرع|[إا]يجار|سداد|قسط|[أا]قساط)/;
const NAME = 23;
function nameAndPurpose(s?: string): { name?: string; purpose?: string } {
  if (!s) return {};
  const cut = Math.min(s.length > NAME && s[NAME] === ' ' ? NAME : s.length, PURPOSE.exec(s)?.index ?? s.length);
  return { name: s.slice(0, cut).trim() || undefined, purpose: s.slice(cut).trim() || undefined };
}

/** What a line is, and who it was with, from the bank's words. */
function finish(t: DebitTxn, parts: string[]) {
  const text = parts.join(' ').replace(/\s+/g, ' ').trim();
  t.description = text;
  t.ref = text.match(/FT\w+/)?.[0];
  const after = (re: RegExp) => text.match(re)?.[1]?.trim();
  const card = text.match(/With\s*Card\s*-\s*\d{12}(\d{4})/i);
  if (card) t.card = card[1];

  if (/^POS\b/.test(text)) {
    t.kind = 'card_purchase';
    // the place ends with its country: EG, or another one's two letters
    t.merchant = after(/\\\w+\s+(.+?)(?:\s*EG|\s[A-Z]{2})?\s*Purchase\s*With/);
  } else if (/^IPN P2M Refund/.test(text)) {
    t.kind = 'refund'; t.merchant = after(/Payer\s*Name:\s*(.+?)\s*(?:Pur\w*)?$/) ?? 'InstaPay refund';
  } else if (/^IPN P2M Outward/.test(text)) {
    t.kind = 'instapay_purchase'; t.merchant = after(/Payee\s*Name:\s*(.+?)\s*Payer/i);
  } else if (/^IPN Outward/.test(text)) {
    // CIB puts card purchases paid through IPN (e.g. Shipblu) here too
    if (/Purchase\s*With\s*Card/i.test(text)) { t.kind = 'card_purchase'; t.merchant = after(/\\\w+\s+Payee\s+(.+?)\s*(?:EG)?\s*Purchase/i); return; }
    t.kind = 'instapay_out';
    t.counterparty = after(/Payee\s*Name:\s*(.+?)\s*Payer\s*Name:/i);
    // the purpose is the phrase after the payer's name (yours); found by its words, so no name is needed
    t.purpose = after(/(Living\s*Exp\w*.*)$/i) || undefined;
    if (t.amount < 0) t.fee = t.date < INSTAPAY_FEES_FROM ? 0 : instapayFeeIncluded(-t.amount);
  } else if (/^IPN Inward/.test(text)) {
    t.kind = 'instapay_in';
    const who = nameAndPurpose(after(/Payer\s*Name:\s*(.+?)\s*(?:Payee|$)/i));
    t.counterparty = who.name; t.purpose = who.purpose;
  } else if (/^ATM WITHDRAWAL/.test(text)) {
    t.kind = 'atm_withdrawal'; t.merchant = after(/\\\w+\s+(.+?)\s*(?:ATM ID|CARD#|$)/i);
  } else if (/^ATM DEPOSIT/.test(text)) {
    t.kind = 'cash_deposit'; t.merchant = after(/\\\w+\s+(.+?)\s*(?:ATM ID|$)/i);
  } else if (t.amount > 0 && /\b(?:SALARY|PAYROLL)\b|DUES OF/i.test(text)) {
    t.kind = 'salary'; t.purpose = after(/((?:SALARY|DUES OF)\s+[A-Z]+\s+\d{4})/i);
  } else if (/Credit Interest/i.test(text) && t.amount > 0) {
    t.kind = 'interest';
  } else if (/Debit Interest/i.test(text)) {
    t.kind = 'bank_fee'; t.merchant = 'Overdraft interest';
  } else if (/ATM OFF US FEES/i.test(text)) {
    t.kind = 'bank_fee'; t.merchant = 'ATM fee';
  } else if (/^Fees Account Transfer/i.test(text)) {
    t.kind = 'bank_fee';
    const what = plainDescription(text.replace(/^Fees Account Transfer/i, '').replace(/\sfor\s+\d+$/i, ''));
    t.merchant = /Minimum Balance/i.test(text) ? 'Minimum balance fee' : /Quarterly/i.test(text) ? 'Quarterly administration fee' : /\p{L}{3}/u.test(what) && what !== UNNAMED ? what : 'Account fee';
  } else if (/Settlement of My Credit Card|MASTER DIR PAYMENT/i.test(text)) {
    t.kind = 'card_payment';
  } else if (/^Inward ACH/i.test(text)) {
    t.kind = 'other_in';
    t.counterparty = after(/Funds\s*B\/O\s+(?:[\d\s]*\s)?(\p{L}.{2,})$/u);   // who sent it, when the line has room for the name
  }
}

const UNNAMED = 'Unnamed transaction';
/** The bank's wording without its reference numbers, for a kind of line that isn't known yet: every "Cheque Deposit" gets one name. */
export function plainDescription(text: string): string {
  const s = text.replace(/\bFT\w+(?:\\\w+)?/g, ' ').replace(/\b(?=\w*\d)\w{6,}\b/g, ' ').replace(/[\s\-#:/\\]+/g, ' ').trim().slice(0, 40).trim();
  return s ? s.toLowerCase().replace(/^\p{L}/u, c => c.toUpperCase()) : UNNAMED;
}

/** InstaPay transfers were free until the fee started for everyone. */
const INSTAPAY_FEES_FROM = '2025-04-01';
/** Statement shows transfer + fee as one amount: find the fee inside it. */
function instapayFeeIncluded(total: number): number {
  const { min, max } = config().fees.instapay;
  for (let a = Math.floor((total - max) * 100); a <= Math.round((total - min) * 100); a++) {
    const amt = a / 100;
    if (Math.abs(amt + FEES.instapay(amt) - total) < 0.005) return Math.round((total - amt) * 100) / 100;
  }
  return 0;
}
