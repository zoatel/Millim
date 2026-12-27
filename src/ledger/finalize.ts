/** The steps after merging, always in this order. Used by the report now and by the Worker later. */
import type { Entry } from './build.ts';
import { POLICY, type Policy } from './policy.ts';
import { applyGroups, applyOverrides, applyPeople, applyPlaces, type Rules } from './rules.ts';
import { settleHousehold, type HouseholdResult, type HouseholdOptions } from './household.ts';
import { markReimbursements } from './merge.ts';
import { netPeople } from './netting.ts';

export interface FinalizeStats { overrides: number; household: HouseholdResult; paybacks: number; netted: number; oneOffs: number }

export function finalize(entries: Entry[], rules: Rules, policy: Policy = POLICY, household: Partial<HouseholdOptions> = {}): FinalizeStats {
  applyPeople(entries, rules);                             // people rules: family, wallets, trusted friends (their transfers = paybacks)
  applyPlaces(entries, rules);                             // your names (and categories) for places
  const overrides = applyOverrides(entries, rules);       // your explicit labels win
  applyGroups(entries, rules);                             // transactions you grouped for one reason (always one-offs)
  const householdResult = settleHousehold(entries, household); // family shopping + parents' paybacks
  const paybacks = markReimbursements(entries);            // exact pay-backs from anyone else
  const netted = netPeople(entries);                       // back-and-forth with the same person
  let oneOffs = 0;
  for (const e of entries) {
    // a fix you undo later leaves the entry as it would have been here: a big expense is still a one-off
    if (e.fixBase && e.fixBase.oneOff === undefined && e.fixBase.type === 'expense' && e.fixBase.amount >= policy.oneOffThreshold && e.fixBase.category !== 'Household') e.fixBase.oneOff = true;
    if (e.oneOff === undefined && e.type === 'expense' && e.amount >= policy.oneOffThreshold && e.category !== 'Household') { e.oneOff = true; oneOffs++; }
  }
  entries.sort((a, b) => a.date.localeCompare(b.date));
  return { overrides, household: householdResult, paybacks, netted, oneOffs };
}
