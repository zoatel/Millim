/**
 * Combine bank statements (exact, complete — but monthly and without times) with the SMS ledger
 * (live, with times — but missing whatever the bank never texted).
 *
 *  - Inside a statement's period the statement wins. Matching SMS lend it their time of day.
 *  - After the period, the SMS ledger (with its inferred salary/fees/interest) is used.
 *  - Card charges made just before a statement closed but posted after it stay from SMS.
 */
import type { Entry } from './build.ts';

export interface Coverage { account: string; until: string } // last date (YYYY-MM-DD) the statement covers
export interface MergeStats { statement: number; enrichedWithTime: number; smsKept: number; smsDropped: number; smsUnmatchedInPeriod: Entry[] }

const r2 = (n: number) => Math.round(n * 100) / 100;
const POSTING_LAG_DAYS = 14;
const dayDiff = (a: string, b: string) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 864e5;

export function mergeLedgers(statement: Omit<Entry, 'id'>[], sms: Entry[], coverage: Coverage[]): { entries: Entry[]; stats: MergeStats } {
  const until = new Map(coverage.map(c => [c.account, c.until]));
  const covered = (e: { account: string; date: string }) => { const u = until.get(e.account); return !!u && e.date.slice(0, 10) <= u; };

  const st: Entry[] = statement.map((e, i) => ({ id: `st-${i}`, ...e }));
  const used = new Set<string>();
  let enriched = 0;

  // 1) give statement lines the exact time from their SMS twin
  // Statements show the posting date: usually 0–8 days after the SMS, up to ~12 over holidays (Eid). Prefer the same merchant, then the closest day.
  const lag = (smsDate: string, stDate: string) => (Date.parse(stDate.slice(0, 10)) - Date.parse(smsDate.slice(0, 10))) / 864e5;
  for (const e of st) {
    const candidates = sms.filter(s => !used.has(s.id) && s.source === 'sms' && s.account === e.account && s.type === e.type
      && Math.abs(s.amount - e.amount) < 0.01 && lag(s.date, e.date) >= -3 && lag(s.date, e.date) <= POSTING_LAG_DAYS);
    const twin = candidates.sort((a, b) => Number(b.merchant === e.merchant) - Number(a.merchant === e.merchant)
      || Math.abs(lag(a.date, e.date)) - Math.abs(lag(b.date, e.date)))[0];
    if (twin) {
      used.add(twin.id); e.date = twin.date.length > 10 ? twin.date : e.date; e.smsId = twin.smsId; enriched++;
      if (twin.applePay) e.applePay = true;
      // some statement lines have no merchant name; the SMS usually does
      if (e.category === 'Uncategorized' && twin.category !== 'Uncategorized') {
        e.merchant = twin.merchant; e.category = twin.category; e.needsReview = twin.needsReview;
      }
    }
  }

  // 2) SMS-side entries: keep only what the statements don't cover
  const kept: Entry[] = [], unmatchedInPeriod: Entry[] = [];
  let dropped = 0;
  for (const s of sms) {
    if (!covered(s)) { kept.push(s); continue; }
    if (s.source === 'sms' && !used.has(s.id)) {
      // made in the last days of the period but posted after the statement closed
      const u = until.get(s.account)!;
      if (s.type !== 'transfer' && dayDiff(s.date, u) <= POSTING_LAG_DAYS) { kept.push(s); continue; }
      unmatchedInPeriod.push(s);
    }
    dropped++;
  }

  const entries = [...st, ...kept].sort((a, b) => a.date.localeCompare(b.date));
  return { entries, stats: { statement: st.length, enrichedWithTime: enriched, smsKept: kept.length, smsDropped: dropped, smsUnmatchedInPeriod: unmatchedInPeriod } };
}

/**
 * Someone sends you exactly what you paid for something a few days earlier (to the piastre)
 * → it's a pay-back: turn the income into a refund of that expense so spending isn't inflated.
 */
export function markReimbursements(entries: Entry[]): number {
  let n = 0;
  for (const inc of entries) {
    if (inc.type !== 'income' || !['Family', 'Received via InstaPay'].includes(inc.category)) continue;
    if (Number.isInteger(inc.amount)) continue; // round amounts match by coincidence too often
    const exp = entries.find(e => e.type === 'expense' && e.source !== 'fee' && !['Bank Fees', 'Household'].includes(e.category)
      && Math.abs(e.amount - inc.amount) < 0.005 && e.date <= inc.date && dayDiff(e.date, inc.date) <= 7);
    if (!exp) continue;
    inc.note = `paid back by ${inc.merchant} for ${exp.merchant} on ${exp.date.slice(0, 10)}`;
    inc.type = 'expense'; inc.amount = -r2(inc.amount); inc.category = exp.category; inc.merchant = `${exp.merchant} (paid back)`;
    n++;
  }
  return n;
}
