/**
 * From statement files to a history: recognise each file, check it against the bank's own figures, then put any number
 * of files together (any order, overlapping, several months each) into whole months, and say what's missing.
 *
 * Pure: takes the text of each PDF (pdfLayout.ts, or pdftotext -layout). Used by the setup and the Statements screen.
 */
import { checkPeriod, parseCibDebitStatement, type DebitPeriod, type DebitTxn } from './cibDebit.ts';
import { checkCredit, readCredit, type CreditStatement } from './cibCredit.ts';
import { dayAfter, plainText, r2 } from './text.ts';

export interface StatementFile {
  name: string;
  kind: 'debit' | 'credit' | 'unknown';
  problem?: string;                 // why it can't be used, in a sentence. Without one, everything kept from it adds up
  left?: string;                    // it's used, but a part of it isn't: which, and why
  months: string[];                 // the months it touches
  lines: number;
  account?: string;                 // last 4 digits of the account number or the card
  periods?: DebitPeriod[];
  credit?: CreditStatement[];
}

export interface Found {
  accountNumbers: string[];         // last 4 digits: the debit cards seen, then the account number
  cardNumbers: string[];
  creditLimit?: number;
  dueDay?: number;
  closesOn?: { day: number; sure: boolean };   // the day the card's statement closes; not sure when the lines leave room
  salary?: { amount: number; months: number };
}
export interface Combined {
  debit: Record<string, DebitTxn[]>;           // whole calendar months only
  credit: CreditStatement[];
  found: Found;
  notes: string[];                             // what's missing or was left out, in sentences
  used: string[];                              // names of the files that count
}

const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym: string) => `${NAMES[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
export const nextMonth = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1)).toISOString().slice(0, 7);
const lastDay = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);
export const listOf = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const monthsBetween = (a: string, b: string) => { const out: string[] = []; for (let m = a; m <= b; m = nextMonth(m)) out.push(m); return out; };
const uniq = <T>(xs: T[]) => [...new Set(xs)];

const AGAIN = 'Download it again from CIB Online Banking, as a PDF.';
const monthsOf = (p: DebitPeriod) => monthsBetween(dayAfter(p.from).slice(0, 7), p.until.slice(0, 7));

/**
 * Read one file. Each month in it stands on its own: it's used only if it agrees with the bank's own totals, and one
 * that doesn't is left out without losing the others.
 */
export function readStatement(name: string, raw: string, { currency = 'EGP' } = {}): StatementFile {
  const no = (problem: string): StatementFile => ({ name, kind: 'unknown', months: [], lines: 0, problem });
  const text = plainText(raw), solid = text.replace(/\s/g, '');
  if (solid.length < 40) return no('This PDF has no text in it, only pictures (a scan or a photo). Download the statement itself from CIB Online Banking.');
  if ((solid.match(/[\p{L}\p{N}\p{P}\p{S}]/gu)?.length ?? 0) < solid.length * 0.7) return no(`The letters in this PDF are scrambled, so it can't be read. ${AGAIN}`);

  const card = readCredit(text), account = parseCibDebitStatement(text);
  const foreign: string[] = [], bad: { month?: string; why: string }[] = [...card.broken];
  const credit = card.statements.filter(s => { const w = checkCredit(s); if (w.length) bad.push({ month: s.month, why: listOf(w.slice(0, 2)) }); return !w.length; });
  const periods = account.periods.filter(p => {
    if (p.info?.iban && p.info.iban.slice(4, 8) !== '0010') { foreign.push('This is another bank\'s statement. Only CIB statements can be read for now.'); return false; }
    if (p.info?.currency && p.info.currency !== currency) { foreign.push(`This account is in ${p.info.currency}. Only ${currency} accounts can be read for now.`); return false; }
    const w = checkPeriod(p); if (w.length) bad.push({ month: p.until.slice(0, 7), why: listOf(w.slice(0, 2)) });
    return !w.length;
  });
  if (account.periods.length) for (const month of account.stray) bad.push({ month, why: 'the page with its opening balance is missing' });
  const reasons = uniq(bad.map(b => `${b.month ? `${monthName(b.month)}: ` : ''}${b.why}`));

  if (!credit.length && !periods.length) {
    if (foreign.length) return no(foreign[0]);
    if (reasons.length) return no(`It doesn't add up, so it isn't used. ${reasons.slice(0, 3).join('. ')}. ${AGAIN}`);
    if (/Type of Credit Card|Card Number|Card Limit/i.test(text)) return no('This looks like a credit card statement, but its opening and closing balances weren\'t found.');
    if (/Account Number|IBAN/i.test(text)) return no('This looks like an account statement, but its opening balance wasn\'t found.');
    if (/كشف حساب|رقم الحساب|رقم البطاقة|الرصيد/.test(text)) return no('This looks like a statement in Arabic. Only CIB\'s English statements can be read for now.');
    return no('This doesn\'t look like a CIB account or credit card statement.');
  }
  const left = [...reasons.slice(0, 2).map(r => `Left out: ${r}.`), ...(reasons.length > 2 ? [`${reasons.length - 2} more left out.`] : []), ...(reasons.length ? ['The rest of this file is used.'] : []), ...uniq(foreign).map(f => `Another account in it is left out. ${f}`)];
  return { name, kind: periods.length ? 'debit' : 'credit', months: uniq([...periods.flatMap(monthsOf), ...credit.map(s => s.month)]),
    lines: [...periods, ...credit].reduce((t, x) => t + x.txns.length, 0), account: periods.at(-1)?.info?.account?.slice(-4) ?? credit.at(-1)?.card,
    ...(periods.length ? { periods } : {}), ...(credit.length ? { credit } : {}), ...(left.length ? { left: left.join(' ') } : {}) };
}

/** What one file has about one account or one card. */
interface Part { file: string; key: string; digits: string[]; months: string[]; lines: number; periods: DebitPeriod[]; credit: CreditStatement[] }
function partsOf(files: StatementFile[], kind: 'periods' | 'credit'): Part[] {
  const out = new Map<string, Part>();
  for (const f of files) for (const x of f[kind] ?? []) {
    const own = 'month' in x ? x.card : x.info?.account, key = own ?? '', id = `${f.name}|${files.indexOf(f)}|${key}`;
    const p = out.get(id) ?? { file: f.name, key, digits: own ? [own.slice(-4)] : [], months: [], lines: 0, periods: [], credit: [] };
    if ('month' in x) { p.credit.push(x); p.months.push(x.month); }
    else { p.periods.push(x); p.months.push(...monthsOf(x)); p.digits = uniq([...p.digits, ...x.txns.flatMap(t => t.card ?? [])]); }
    p.lines += x.txns.length; out.set(id, p);
  }
  return [...out.values()];
}

/**
 * Put the readable files together. `mine`: digits already in the setup, so another account's statement is left out.
 * `have`: the months already stored, so they aren't called missing.
 */
export function combineStatements(files: StatementFile[], mine: { current?: string[]; credit?: string[] } = {}, have: { debit?: string[]; credit?: string[] } = {}): Combined {
  const good = files.filter(f => !f.problem), notes: string[] = [];
  const accountParts = oneAccount(partsOf(good, 'periods'), mine.current, 'account', notes), cardParts = oneAccount(partsOf(good, 'credit'), mine.credit, 'credit card', notes);
  const apart = (a: string, b: string, what: string) => notes.push(`${what} for ${a} and ${b} don't follow on from each other: the second doesn't start with the balance the first ends with.`);

  // current account: periods end to end make a stretch of days; the calendar months fully inside it count
  const periods = [...new Map(accountParts.flatMap(f => f.periods).sort((a, b) => a.txns.length - b.txns.length).map(p => [`${p.from} ${p.until}`, p])).values()]
    .sort((a, b) => a.from.localeCompare(b.from) || b.until.localeCompare(a.until));
  const debit: Record<string, DebitTxn[]> = {}, part = new Set<string>();
  let stretch: DebitPeriod[] = [];
  const close = () => {
    if (!stretch.length) return;
    let first = dayAfter(stretch[0].from), last = stretch.at(-1)!.until;
    // the oldest statement starts at 0.00 inside a month: a new account, and there's nothing before it
    if (stretch[0] === periods[0] && !periods[0].opening && !first.endsWith('-01') && !have.debit?.some(m => m < first.slice(0, 7))) {
      notes.push(`Your account starts at 0.00 on ${+first.slice(8)} ${monthName(first.slice(0, 7))}, so that month counts from there.`);
      first = `${first.slice(0, 7)}-01`;
    }
    // one statement over several months with nothing at its end: its date may be the day it was made, not its last day
    const end = stretch.at(-1)!, lastLine = end.txns.at(-1)?.date.slice(0, 7);
    if (lastLine && monthsOf(end).length > 1 && lastLine < last.slice(0, 7)) last = lastDay(lastLine);
    for (const m of monthsBetween(first.slice(0, 7), stretch.at(-1)!.until.slice(0, 7))) if (first <= `${m}-01` && last >= lastDay(m)) debit[m] = []; else part.add(m);
    // a line dated outside its own statement still belongs to that statement
    for (const p of stretch) for (const t of p.txns) { const start = dayAfter(p.from), on = t.date < start ? start : t.date > p.until ? p.until : t.date; debit[on.slice(0, 7)]?.push(t); }
    stretch = [];
  };
  for (let p of periods) {
    const end = stretch.at(-1);
    if (end && p.until <= end.until) continue;                          // already inside a longer period
    if (end && p.from < end.until) {                                    // an overlap: only the later days, if both have the same balance where they meet
      const later = p.txns.filter(t => t.date > end.until), met = r2(p.opening + p.txns.reduce((t, x) => t + (x.date > end.until ? 0 : x.amount), 0));
      if (end.closing !== undefined && Math.abs(met - end.closing) < 0.005) p = { ...p, from: end.until, opening: met, txns: later };
    }
    if (end && p.from === end.until && end.closing !== undefined && Math.abs(p.opening - end.closing) > 0.005) apart(monthName(end.until.slice(0, 7)), monthName(dayAfter(p.from).slice(0, 7)), 'The account statements');
    if (end && p.from !== end.until) close();                           // a hole, or an overlap that can't be joined
    stretch.push(p);
  }
  close();
  for (const m of part) if (debit[m]) part.delete(m);

  // credit card: one statement per month
  const byMonth = new Map<string, CreditStatement>();
  for (const s of cardParts.flatMap(f => f.credit)) {
    const other = byMonth.get(s.month);
    if (other && (other.closing !== s.closing || other.txns.length !== s.txns.length)) notes.push(`There are two different credit card statements for ${monthName(s.month)}. The ${s.txns.length >= other.txns.length ? 'one with more lines' : 'first one'} is used.`);
    if (!other || s.txns.length >= other.txns.length) byMonth.set(s.month, s);
  }
  const credit = [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  while (credit.length > 1 && !credit[0].txns.length && !credit[0].closing) credit.shift();      // before the card was used
  credit.forEach((s, i) => { const b = credit[i - 1]; if (b && nextMonth(b.month) === s.month && Math.abs(b.closing - s.opening) > 0.005) apart(monthName(b.month), monthName(s.month), 'The credit card statements'); });

  const dm = Object.keys(debit).sort(), cm = credit.map(s => s.month);
  if (part.size) notes.push(`${listOf([...part].sort().map(monthName))} ${part.size > 1 ? 'aren\'t whole months' : 'isn\'t a whole month'} in your account statements, so ${part.size > 1 ? 'they\'re' : 'it\'s'} left out for now.`);
  const holes = (have: string[], what: string) => {
    const missing = have.length ? monthsBetween(have[0], have.at(-1)!).filter(m => !have.includes(m) && !part.has(m)) : [];
    if (missing.length) notes.push(`${listOf(missing.map(monthName))} ${missing.length > 1 ? 'are' : 'is'} missing from your ${what} statements.`);
  };
  holes(uniq([...dm, ...(have.debit ?? [])]).sort(), 'account'); holes(uniq([...cm, ...(have.credit ?? [])]).sort(), 'credit card');
  if (!have.debit?.length && dm.length && cm.length && cm[0] > dm[0] && credit[0].opening > 0) notes.push(`Your credit card statements start in ${monthName(cm[0])}. Add earlier ones to complete the months before it.`);
  if (!have.debit?.length && dm.length && cm.length && dm[0] > cm[0]) notes.push(`Your account statements start in ${monthName(dm[0])}. Add earlier ones to complete the months before it.`);

  const txns = dm.flatMap(m => debit[m]);
  return { debit, credit, notes: uniq(notes), used: uniq([...accountParts, ...cardParts].map(p => p.file)),
    found: { accountNumbers: uniq([...uniq(txns.map(t => t.card).filter((c): c is string => !!c)).reverse(), ...accountParts.flatMap(p => (p.key ? [p.key.slice(-4)] : []))]),
      cardNumbers: uniq(credit.map(s => s.card).filter((c): c is string => !!c)).reverse(),
      creditLimit: credit.at(-1)?.limit, dueDay: usualDay(credit.map(s => s.dueDate)), closesOn: closingDay(credit), salary: findSalary(debit) } };
}

/** One account and one card are followed. With several, the one you set up, or else the one with the latest statement (then the busiest). */
function oneAccount(parts: Part[], mine: string[] | undefined, what: string, notes: string[]): Part[] {
  const groups = new Map<string, Part[]>();
  for (const p of parts) groups.set(p.key, [...(groups.get(p.key) ?? []), p]);
  let all = [...groups.values()];
  // a replaced card carries on from the old one's balance: the same card, with new digits
  for (let pair: Part[][] | undefined; (pair = all.flatMap(a => all.filter(b => a !== b && carriesOn(a, b)).map(b => [a, b]))[0]);) all = [...all.filter(l => !pair!.includes(l)), pair.flat()];

  const known = mine?.length ? all.filter(l => l.some(p => !p.digits.length || p.digits.some(d => mine.includes(d)))) : all;
  const last = (l: Part[]) => l.flatMap(p => p.months).sort().at(-1) ?? '', lines = (l: Part[]) => l.reduce((t, p) => t + p.lines, 0);
  known.sort((a, b) => last(b).localeCompare(last(a)) || lines(b) - lines(a));
  // both numbers are in your setup, and no month is on both: an old and a new number of the same card
  const oneCard = mine?.length && what !== 'account' && known.length > 1 && known.every((a, i) => known.slice(i + 1).every(b => !shareMonth(a, b)));
  const keep = oneCard ? known.flat() : known[0] ?? [];
  const names = (ls: Part[][]) => uniq(ls.flat().map(p => p.digits[0] ?? '?')).map(d => `••${d}`);
  const strangers = names(all.filter(l => !known.includes(l))), others = oneCard ? [] : names(known.slice(1));
  if (strangers.length) notes.push(`The statements for ${listOf(strangers)} are left out: that ${what} isn't in your setup. If it's yours, add its last 4 digits in Settings, under ${what === 'account' ? 'Current account' : 'Credit card'}.`);
  if (others.length) notes.push(`One ${what} is followed for now, so the statements for ${listOf(others)} are left out.${what === 'account' ? '' : ' If that\'s an old number of the same card, add it in Settings, under Credit card, then add these statements again.'}`);
  return keep;
}
const shareMonth = (a: Part[], b: Part[]) => a.some(x => x.months.some(m => b.some(y => y.months.includes(m))));
const carriesOn = (a: Part[], b: Part[]) => !shareMonth(a, b) && a.some(p => p.credit.some(x => x.closing && b.some(q => q.credit.some(y => nextMonth(x.month) === y.month && Math.abs(x.closing - y.opening) < 0.005))));

function usualDay(dates: string[]): number | undefined {
  const n = new Map<number, number>();
  for (const d of dates) if (d) n.set(+d.slice(8, 10), (n.get(+d.slice(8, 10)) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** The statement prints no closing day, but it's on or after every line it lists, and before every line on the next one. */
export function closingDay(credit: CreditStatement[]): Found['closesOn'] {
  let from = 0, before = 32;
  for (const s of credit) for (const t of s.txns) {
    const day = +t.posted.slice(8, 10);
    if (t.posted.startsWith(s.month)) from = Math.max(from, day); else before = Math.min(before, day);
  }
  if (!from && before === 32) return undefined;
  if (from >= before) return undefined;                 // the lines contradict one closing day
  return { day: from || before - 1, sure: before - from === 1 };
}

/** What you're paid: the salary lines, or a similar deposit once a month. Only a suggestion: you confirm it. */
export function findSalary(debit: Record<string, DebitTxn[]>): Found['salary'] {
  const months = Object.keys(debit).sort(), recent = months.slice(-4);
  const paid = months.map(m => debit[m].filter(t => t.kind === 'salary')).filter(l => l.length);
  if (paid.length) return { amount: r2(paid.at(-1)![0].amount), months: paid.length };
  if (recent.length < 3) return undefined;
  // no line says "salary": the biggest deposit that isn't from a person or cash, if it comes every month and is about the same
  const tops = recent.map(m => debit[m].filter(t => t.amount >= 1000 && ['other_in', 'unknown'].includes(t.kind)).sort((a, b) => b.amount - a.amount)[0]).filter(Boolean);
  if (tops.length < 3) return undefined;
  const amounts = tops.map(t => t.amount), last = amounts.at(-1)!;
  return amounts.filter(a => Math.abs(a - last) <= last * 0.15).length >= 3 ? { amount: r2(last), months: tops.length } : undefined;
}
