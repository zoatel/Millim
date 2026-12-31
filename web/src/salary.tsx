// "Which one is your salary?" The deposits it could be, from your statements, or an amount you type. Used by the setup and
// by Settings. What counts as a choice is worked out in src/ledger/salary.ts.
import { payOf, type PayChoice } from '../../src/ledger/salary.ts';
import { titleCase } from '../../src/categorize/merchants.ts';
import { listOf } from '../../src/statements/read.ts';
import { shortDate, whole } from './format.ts';
import { NumField } from './setupParts.tsx';

/** `which`: a choice (by who pays), or "other" for the amount typed. */
export interface SalaryPick { which?: string; amount?: number }
export const choiceId = (c: PayChoice) => (c.said ? 'said' : c.from!.name);
/** What's filled in before you say anything: only what the bank itself calls a salary. */
export const firstPick = (choices: PayChoice[]): SalaryPick => (choices[0]?.said ? { which: 'said' } : {});
/** The change to save, or nothing when no choice was made. */
export function salaryBody({ which, amount }: SalaryPick, choices: PayChoice[]) {
  const c = choices.find(x => choiceId(x) === which);
  return c ? { salary: payOf(c), salaryParts: c.parts, salaryFrom: c.from ?? null } : which === 'other' ? { salary: amount ?? 0, salaryFrom: null } : undefined;
}

export function SalaryField({ choices, value, onChange }: { choices: PayChoice[]; value: SalaryPick; onChange: (p: SalaryPick) => void }) {
  const typed = (label: string) => <NumField label={label} value={value.amount || undefined} whenEmpty={0} placeholder="None" onChange={amount => onChange({ which: 'other', amount })} hint="If it arrives without a message, Millim knows it by this amount." />;
  if (!choices.length) return typed('Monthly salary');
  const row = (id: string, name: string, fact?: string, amount?: number) => (
    <label key={id} class={`choice${value.which === id ? ' on' : ''}`}><input type="radio" name="salary" checked={value.which === id} onChange={() => onChange({ ...value, which: id })} />
      <span class="grow"><span class="name" dir="auto">{name}</span>{fact && <span class="sub">{fact}</span>}</span>{amount !== undefined && <span class="num w500 total">{whole(amount)}</span>}</label>
  );
  return (
    <div class="field" role="radiogroup" aria-label="Which one is your salary?"><span>Which one is your salary?</span>
      <div class="choice-list">
        {choices.map(c => row(choiceId(c), c.said ? 'Salary' : titleCase(c.label), `${c.parts.length > 1 ? `${listOf(c.parts.map(whole))}, every month` : c.changes ? `Not always the same. This was on ${shortDate(c.last)}` : `Last on ${shortDate(c.last)}`}`, payOf(c)))}
        {row('other', 'Another amount, or none')}
      </div>
      {value.which === 'other' && typed('Monthly salary')}
    </div>
  );
}
