/** The steps after merging, always in this order. Used by the report now and by the Worker later. */
import type { Entry } from './build.ts';
import { POLICY, type Policy } from './policy.ts';
import { applyGroups, applyOverrides, applyPeople, applyPlaces, undoFixes, undoGroups, type EntryGroup, type Override, type Rules } from './rules.ts';
import { applyCashDeposits, isShared, settleHousehold, type HouseholdResult, type HouseholdOptions } from './household.ts';
import { markReimbursements } from './merge.ts';
import { netPeople, undoNetting } from './netting.ts';
import { applySalary } from './salary.ts';

export interface FinalizeStats { overrides: number; household: HouseholdResult; paybacks: number; netted: number; oneOffs: number }

type InGroups = Set<EntryGroup['entries'][number]>;
/** A fix or a group can be about a line that was only worked out later: the difference with a person, the rest of a transfer. */
function fixMade(entries: Entry[], before: Set<Entry>, rules: Rules, fixed: Map<Override, Entry>, inGroups: InGroups): number {
  const made = entries.filter(e => !before.has(e)), n = applyOverrides(made, rules, fixed).size;
  applyGroups(made, rules, inGroups);
  return n;
}

export function finalize(entries: Entry[], rules: Rules, policy: Policy = POLICY, household: Partial<HouseholdOptions> = {}): FinalizeStats {
  applyPeople(entries, rules);                             // people rules: family, wallets, trusted friends (their transfers = paybacks)
  applyPlaces(entries, rules);                             // your names (and categories) for places
  applySalary(entries, rules);                             // deposits you said are your salary
  const shared = new Set(entries.filter(e => isShared(e, household.account)));
  const fixed = applyOverrides(entries, rules);            // your explicit labels win
  const mine = new Set<Entry>();                           // shared shopping by the rule, but you said it's something of yours
  for (const [o, e] of fixed) if (shared.has(e) && o.category && o.category !== 'Household') mine.add(e);
  const theirs = new Set(entries.filter(e => isShared(e, household.account) && !mine.has(e)));
  const inGroups: InGroups = new Set();
  applyGroups(entries, rules, inGroups);                   // transactions you grouped for one reason (always one-offs)
  for (const e of entries) if (e.group && !theirs.has(e) && isShared(e, household.account)) mine.add(e);   // a group's category is only a label: it makes nobody owe you
  const before = new Set(entries);
  const householdResult = settleHousehold(entries, { ...household, mine }); // family shopping + parents' paybacks
  // exact pay-backs from anyone else (not for something you grouped, and not money you've said what it was)
  const paybacks = markReimbursements(entries.filter(e => !e.group && !(e.type === 'income' && e.fixBase)));
  const netted = netPeople(entries);                       // back-and-forth with the same person
  const later = fixMade(entries, before, rules, fixed, inGroups);

  const big = (e: Entry) => e.type === 'expense' && Math.abs(e.amount) >= policy.oneOffThreshold && e.category !== 'Household';
  const marked = entries.filter(e => e.type === 'expense' && e.oneOff && e.amount > 0);
  let oneOffs = 0;
  for (const e of entries) {
    // a fix or a group you undo later leaves the entry as it would have been here: shared shopping, or a one-off when it's big
    for (const b of [e.fixBase, e.groupBase]) if (b) {
      if ((b === e.fixBase ? shared : theirs).has(e)) b.category = 'Household';
      if (b.oneOff === undefined && big({ ...e, type: b.type, category: b.category })) b.oneOff = true;
    }
    if (e.oneOff !== undefined || e.type !== 'expense') continue;
    // a one-off that's given back is one too, or it would take its price off the usual month
    if (big(e) || (e.amount < 0 && e.category !== 'Household' && marked.some(x => x.merchant === e.merchant && Math.abs(x.amount + e.amount) < 0.01 && x.date <= e.date))) { e.oneOff = true; oneOffs++; }
  }
  entries.sort((a, b) => a.date.localeCompare(b.date));
  return { overrides: fixed.size + later, household: householdResult, paybacks, netted, oneOffs };
}

/**
 * Closed months were finished with the rules of the day they were closed. On every read they get today's: people, places,
 * fixes and groups, so a change (or undoing one) shows in past months at once. What needs more than one month (who owes
 * what) stays as it was closed.
 */
export function reapply(entries: Entry[], rules: Rules): Entry[] {
  undoGroups(entries);
  const oneOffs = undoNetting(entries);
  undoFixes(entries, rules);
  applyPeople(entries, rules);
  applyPlaces(entries, rules);
  applySalary(entries, rules);
  const fixed = applyOverrides(entries, rules), inGroups: InGroups = new Set(), before = new Set(entries);
  applyGroups(entries, rules, inGroups);
  netPeople(entries, oneOffs);
  fixMade(entries, before, rules, fixed, inGroups);
  applyCashDeposits(entries, rules.householdCash);
  return entries.sort((a, b) => a.date.localeCompare(b.date));
}
