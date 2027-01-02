// "Which one is your salary?" The deposits it could be, from your statements, or an amount you type. And when it comes: on a day
// you set, or worked out from the days it came. Used by the setup and by Settings. What counts as a choice is worked out in
// src/ledger/salary.ts.
import { payOf, type PayChoice } from '../../src/ledger/salary.ts';
import { titleCase } from '../../src/categorize/merchants.ts';
import { listOf } from '../../src/statements/read.ts';
import { shortDate, whole } from './format.ts';
import { NumField, ordinal } from './setupParts.tsx';

/** `which`: a choice (by who pays), or "other" for the amount typed. `days`: the day each part comes (0: not set). */
export interface SalaryPick { which?: string; amount?: number; days?: number[] }
export const choiceId = (c: PayChoice) => (c.said ? 'said' : c.from!.name);
/** What's filled in before you say anything: only what the bank itself calls a salary. */
export const firstPick = (choices: PayChoice[]): SalaryPick => (choices[0]?.said ? { which: 'said' } : {});
/** The change to save, or nothing when no choice was made. */
export function salaryBody(pick: SalaryPick, choices: PayChoice[]) {
  const c = choices.find(x => choiceId(x) === pick.which), salaryDays = eachDay(partsOf(pick, choices), pick.days);
  return c ? { salary: payOf(c), salaryParts: c.parts, salaryFrom: c.from ?? null, salaryDays } : pick.which === 'other' ? { salary: pick.amount ?? 0, salaryFrom: null, salaryDays } : undefined;
}
/** What comes each month, in one amount or several. None: no salary. */
export const partsOf = ({ which, amount }: SalaryPick, choices: PayChoice[]): number[] => choices.find(x => choiceId(x) === which)?.parts ?? (which === 'other' && amount! > 0 ? [amount!] : []);
/** A day for each part, and no more. */
export const eachDay = (parts: number[], days: number[] = []) => parts.map((_, i) => days[i] ?? 0);

/** When it comes. Only a day you're sure of: without one it's worked out from the days it came. */
export function SalaryDays({ parts, value, onChange }: { parts: number[]; value?: number[]; onChange: (days: number[]) => void }) {
  const days = eachDay(parts, value);
  return (
    <>{parts.map((amount, i) => (
      <label class="field" key={i}><span>{parts.length > 1 ? <>When does the <span class="num">{whole(amount)}</span> come?</> : 'When does it come?'}</span>
        <select class="control" value={days[i]} onChange={e => onChange(days.map((d, k) => (k === i ? Number((e.target as HTMLSelectElement).value) : d)))}>
          <option value={0}>Not on a fixed day</option>
          {Array.from({ length: 30 }, (_, n) => n + 1).map(d => <option key={d} value={d}>On the {ordinal(d)}</option>)}
          <option value={31}>On the last day of the month</option></select>
        {i === parts.length - 1 && <span class="hint">{days.every(d => d > 0) ? 'It can still come a few days early or late.' : 'Millim works it out from the days it came before.'}</span>}</label>
    ))}</>
  );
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
