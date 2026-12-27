/**
 * From statement files to a history: recognise each file, check it against the bank's own figures, then put any number
 * of files together (any order, overlapping, several months each) into whole months, and say what's missing.
 *
 * Pure: takes the text of each PDF (pdfLayout.ts, or pdftotext -layout). Used by the setup and the Statements screen.
 */
import { checkPeriod, parseCibDebitStatement, type DebitPeriod, type DebitTxn } from './cibDebit.ts';
import { checkCredit, parseCibCreditStatement, type CreditStatement } from './cibCredit.ts';

export interface StatementFile {
  name: string;
  kind: 'debit' | 'credit' | 'unknown';
  problem?: string;                 // why it can't be used, in a sentence. Without one, everything in it adds up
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

const r2 = (n: number) => Math.round(n * 100) / 100;
const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym: string) => `${NAMES[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
const nextDay = (d: string) => new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10);
export const nextMonth = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 1)).toISOString().slice(0, 7);
const lastDay = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);
export const listOf = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const monthsBetween = (a: string, b: string) => { const out: string[] = []; for (let m = a; m <= b; m = nextMonth(m)) out.push(m); return out; };
const uniq = <T>(xs: T[]) => [...new Set(xs)];

/** Read one file. It's used only if every period or statement in it agrees with the bank's own totals. */
export function readStatement(name: string, text: string, { currency = 'EGP' } = {}): StatementFile {
  const no = (problem: string): StatementFile => ({ name, kind: 'unknown', months: [], lines: 0, problem });
  if (text.replace(/\s/g, '').length < 40) return no('This PDF has no text in it, only pictures (a scan or a photo). Download the statement itself from CIB Online Banking.');

  if (/Type of Credit Card|Card Number/.test(text)) {
    const credit = parseCibCreditStatement(text);
    if (!credit.length) return no('This looks like a credit card statement, but its opening and closing balances weren\'t found.');
    const wrong = credit.flatMap(s => { const w = checkCredit(s); return w.length ? [`${monthName(s.month)}: ${listOf(w)}`] : []; });
    return { name, kind: 'credit', months: uniq(credit.map(s => s.month)), lines: credit.reduce((t, s) => t + s.txns.length, 0), account: credit.at(-1)!.card, credit,
      ...(wrong.length ? { problem: `It doesn't add up, so it isn't used. ${wrong.slice(0, 3).join('. ')}.` } : {}) };
  }
  if (/Account Number|IBAN/.test(text)) {
    const { periods, info } = parseCibDebitStatement(text);
    if (info.iban && info.iban.slice(4, 8) !== '0010') return no('This is another bank\'s statement. Only CIB statements can be read for now.');
    if (info.currency && info.currency !== currency) return no(`This account is in ${info.currency}. Only ${currency} accounts can be read for now.`);
    if (!periods.length) return no('This looks like an account statement, but its opening balance wasn\'t found.');
    const wrong = periods.flatMap(p => { const w = checkPeriod(p); return w.length ? [`${monthName(p.until.slice(0, 7))}: ${listOf(w)}`] : []; });
    return { name, kind: 'debit', months: uniq(periods.flatMap(p => monthsBetween(nextDay(p.from).slice(0, 7), p.until.slice(0, 7)))), lines: periods.reduce((t, p) => t + p.txns.length, 0),
      account: info.account?.slice(-4), periods, ...(wrong.length ? { problem: `It doesn't add up, so it isn't used. ${wrong.slice(0, 3).join('. ')}.` } : {}) };
  }
  return no('This doesn\'t look like a CIB account or credit card statement.');
}

/**
 * Put the readable files together. `mine`: digits already in the setup, so another account's statement is left out.
 * `have`: the months already stored, so they aren't called missing.
 */
export function combineStatements(files: StatementFile[], mine: { current?: string[]; credit?: string[] } = {}, have: { debit?: string[]; credit?: string[] } = {}): Combined {
  const good = files.filter(f => !f.problem && f.kind !== 'unknown'), notes: string[] = [];
  const debitFiles = oneAccount(good.filter(f => f.kind === 'debit'), mine.current, 'account', notes, f => f.months.at(-1)!);
  const creditFiles = oneAccount(good.filter(f => f.kind === 'credit'), mine.credit, 'credit card', notes, f => f.months.at(-1)!);

  // current account: periods end to end make a stretch of days; the calendar months fully inside it count
  const periods = [...new Map(debitFiles.flatMap(f => f.periods!).sort((a, b) => a.txns.length - b.txns.length).map(p => [`${p.from} ${p.until}`, p])).values()]
    .sort((a, b) => a.from.localeCompare(b.from) || b.until.localeCompare(a.until));
  const debit: Record<string, DebitTxn[]> = {}, part = new Set<string>();
  let stretch: DebitPeriod[] = [];
  const close = () => {
    if (!stretch.length) return;
    const first = nextDay(stretch[0].from), last = stretch.at(-1)!.until;
    for (const m of monthsBetween(first.slice(0, 7), last.slice(0, 7))) {
      if (first <= `${m}-01` && last >= lastDay(m)) debit[m] = stretch.flatMap(p => p.txns).filter(t => t.date.startsWith(m)); else part.add(m);
    }
    stretch = [];
  };
  for (const p of periods) {
    const end = stretch.at(-1);
    if (end && p.until <= end.until) continue;                          // already inside a longer period
    if (end && p.from !== end.until) close();                           // a hole, or an overlap that can't be joined
    stretch.push(p);
  }
  close();
  for (const m of part) if (debit[m]) part.delete(m);

  // credit card: one statement per month
  const credit = [...new Map(creditFiles.flatMap(f => f.credit!).map(s => [s.month, s])).values()].sort((a, b) => a.month.localeCompare(b.month));
  while (credit.length > 1 && !credit[0].txns.length && !credit[0].closing) credit.shift();      // before the card was used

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
  return { debit, credit, notes, used: [...debitFiles, ...creditFiles].map(f => f.name),
    found: { accountNumbers: uniq([...uniq(txns.map(t => t.card).filter((c): c is string => !!c)).reverse(), ...debitFiles.map(f => f.account).filter((a): a is string => !!a)]),
      cardNumbers: uniq(credit.map(s => s.card).filter((c): c is string => !!c)).reverse(),
      creditLimit: credit.at(-1)?.limit, dueDay: usualDay(credit.map(s => s.dueDate)), closesOn: closingDay(credit), salary: findSalary(debit) } };
}

/** One account and one card are followed. With several, the one you set up, or else the one with the latest statement. */
function oneAccount(files: StatementFile[], mine: string[] | undefined, what: string, notes: string[], latest: (f: StatementFile) => string): StatementFile[] {
  const groups = new Map<string, StatementFile[]>();
  for (const f of files) {
    // a replaced card carries on from the old one's balance: the same card, with new digits
    const joined = f.kind !== 'credit' ? undefined : [...groups].find(([, l]) => l.some(g => follows(g.credit!, f.credit!) || follows(f.credit!, g.credit!)))?.[0];
    const key = joined ?? f.account ?? '';
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const all = [...groups.values()], known = mine?.length ? all.filter(l => l.some(f => !f.account || mine.includes(f.account))) : all;
  const keep = known.sort((a, b) => b.map(latest).sort().at(-1)!.localeCompare(a.map(latest).sort().at(-1)!) || b.length - a.length)[0] ?? [];
  const left = uniq(all.filter(l => l !== keep).flat().map(f => f.account ?? '?'));
  if (left.length) notes.push(mine?.length ? `The statements for ••${listOf(left)} are left out: that ${what} isn't in your setup.` : `One ${what} is followed for now, so the statements for ••${left.join(' and ••')} are left out.`);
  return keep;
}
const follows = (a: CreditStatement[], b: CreditStatement[]) => { const x = a.at(-1)!, y = b[0]; return a.at(-1)!.card !== y.card && nextMonth(x.month) === y.month && x.closing > 0 && Math.abs(x.closing - y.opening) < 0.005; };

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
