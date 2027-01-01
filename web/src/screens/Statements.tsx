// Statements — "Close a month with the bank's own numbers."
// The PDF is read here, on your device (pdf.js), checked against its own totals, merged with the
// statements already stored, and the months are closed in the browser; the Worker only stores the result.
import { useMemo, useState } from 'preact/hooks';
import { config, hasCard, idOf, inUse, useConfig, type AppConfig } from '../../../src/config.ts';
import { missingDays } from '../../../src/live/compute.ts';
import { accountOf } from '../../../src/ledger/accounts.ts';
import { statementOf } from '../../../src/ledger/installments.ts';
import { combineStatements, listOf, nextMonth } from '../../../src/statements/read.ts';
import { accountsWith, asIf } from '../accounts.ts';
import { api } from '../api.ts';
import { cur, shortDate, monthName, whole } from '../format.ts';
import { closedText, planClose, readFiles, saveClose, shortSpan, StatementPicker, storeFrom, type CloseInputs, type Picked, type Plan } from '../statementFiles.tsx';
import { Blank, toast, useApi } from '../ui.tsx';

/**
 * Months that only messages know about, and that these statements jump over: up to the last statement the bank's lines are
 * the ones that count, so what the messages say about a month in between would be gone until its statement is added.
 */
function skipped(inputs: CloseInputs, plan: Plan): string[] {
  const has = new Set([...Object.keys(inputs.statements), ...Object.keys(plan.changed)]);
  return [...new Set(inputs.sms.flatMap(({ receivedAt, parsed }) => {
    const a = accountOf(parsed), day = receivedAt.slice(0, 10), until = a && plan.result.coverage[a.id];
    if (!a || !until || parsed.effect === 'info' || parsed.effect === 'ignore' || day > until || day <= (inputs.coverage[a.id] ?? '')) return [];
    const month = a.kind === 'credit' ? statementOf(day) : day.slice(0, 7);
    return has.has(`stmt:${a.kind === 'credit' ? 'credit' : 'debit'}:${month}`) ? [] : [month];
  }))].sort();
}

export function Statements({ onDone }: { onDone: () => void }) {
  const { data: inputs, error, loading, reload } = useApi<CloseInputs>('close/inputs');
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const reading = picked.some(p => p.state === 'reading');
  const add = (now: CloseInputs) => {
    const store = storeFrom(now.statements), digits = (kind: string) => inUse().find(a => a.kind === kind)?.numbers;
    return combineStatements(readFiles(picked), { current: digits('current'), credit: digits('credit') }, { debit: Object.keys(store.debit), credit: Object.keys(store.credit) });
  };
  const { plan, notes, lines, failed, accounts } = useMemo(() => {
    const none = { plan: null, notes: [] as string[], lines: 0, failed: '', accounts: config().accounts };
    if (!inputs || loading || reading || !picked.length) return none; // months are only worked out from fresh data
    const c = add(inputs), lines = [...Object.values(c.debit), ...c.credit.map(s => s.txns)].reduce((t, l) => t + l.length, 0);
    if (!Object.keys(c.debit).length && !c.credit.length) return { ...none, notes: c.notes };
    const accounts = accountsWith(c);
    try { return { plan: asIf(accounts, () => planClose(inputs, c)), notes: c.notes, lines, failed: '', accounts }; }
    catch (x) { return { ...none, notes: c.notes, failed: `These months couldn't be added: ${(x as Error).message}` }; }
  }, [inputs, loading, picked, reading]);

  if (!inputs) return <Blank title="Statements" error={error} retry={reload} />;
  const store = storeFrom(inputs.statements);
  const debitMonths = Object.keys(store.debit).sort(), creditMonths = Object.keys(store.credit).sort();
  const holes = (have: string[]) => { const out: string[] = []; for (let m = have[0]; m && m < have.at(-1)!; m = nextMonth(m)) if (!have.includes(m)) out.push(monthName(m)); return out; };
  const have = (name: string, months: string[]) => <><div><dt>{name}</dt><dd>{months.length ? shortSpan(months) : 'None yet'}</dd></div>
    {holes(months).length > 0 && <div><dt>Missing</dt><dd>{listOf(holes(months))}</dd></div>}</>;

  const fresh = accounts.filter(a => a.numbers.length && !inUse().some(b => b.id === a.id));   // this statement is the first anyone hears of it
  const commit = async () => {
    if (!plan || busy) return;
    setBusy(true); setErr(null);
    try {
      await saveClose(plan, now => asIf(accounts, () => planClose(now, add(now))));
      if (fresh.length) { const next = await api<AppConfig>('config', { body: { accounts } }); localStorage.setItem('millim.config', JSON.stringify(next)); useConfig(next); }
      setPicked([]); reload(); onDone(); toast('Your statements are added');
    } catch (x) { setErr(String((x as Error).message)); }
    setBusy(false);
  };

  const gone = plan ? skipped(inputs, plan) : [], many = gone.length > 1;
  const cov = inputs.coverage, gap = missingDays(inputs), again = !!plan && Object.keys(plan.changed).every(k => k in inputs.statements);
  return (
    <div class="screen narrow">
      <header class="title-row">
        <div>
          <h1>Statements</h1>
          <p class="subline">{!closedText(cov) ? "A statement adds your history, checked against the bank's own totals." : `Checked with the bank's numbers up to ${closedText(cov)}.`}</p>
        </div>
      </header>

      <section class="card">
        <header class="card-head"><h2>Add a statement</h2></header>
        <StatementPicker picked={picked} onChange={f => { setErr(null); setPicked(f); }} disabled={busy}
          hint={`PDFs from ${config().bank} Online Banking. They stay on this device.`} />
        {notes.map(n => <p class="note" key={n}>{n}</p>)}
        {plan && (
          <div class="plan">
            <h3>What will change</h3>
            <dl class="kv">
              {fresh.map(a => <div key={a.id}><dt>New</dt><dd>{a.name} {a.numbers.map(n => `••${n}`).join(' ')}</dd></div>)}
              {(['current', 'credit'] as const).filter(k => plan.result.coverage[idOf(k)]).map(k => (
                <div key={k}><dt>{k === 'current' ? 'Account' : 'Credit card'}, up to</dt><dd>{cov[idOf(k)] && cov[idOf(k)] !== plan.result.coverage[idOf(k)] ? `${shortDate(cov[idOf(k)])} → ` : ''}<b>{shortDate(plan.result.coverage[idOf(k)])}</b></dd></div>
              ))}
              <div><dt>Transactions in {picked.length > 1 ? 'these files' : 'this file'}</dt><dd class="num">{whole(lines)}</dd></div>
              {plan.result.stats.typical > 0 && <div><dt>Your usual month</dt><dd class="num">{whole(plan.result.stats.typical)} {cur()}</dd></div>}
            </dl>
            {gone.length > 0 ? <p class="meta-line warn-ink" role="alert">{listOf(gone.map(monthName))} {many ? "aren't" : "isn't"} in {picked.length > 1 ? 'these files' : 'this file'}. What your messages say about {many ? 'those months' : 'that month'} won't count until you add {many ? 'their statements' : 'its statement'} too.</p>
              : <p class="meta-line">{again ? 'You already have these months, so they are replaced. Your edits stay.' : "The bank's own lines replace the messages for those days. Your edits stay."}</p>}
            <div class="row-actions"><button class="btn primary" disabled={busy} onClick={commit}>{busy ? 'Adding…' : gone.length ? 'Add anyway' : again ? 'Replace these months' : 'Add these months'}</button></div>
          </div>
        )}
        {(err || failed) && <p class="error-line" role="alert">{err || failed}</p>}
      </section>

      <section class="card">
        <header class="card-head"><h2>Already added</h2></header>
        <dl class="kv">
          {have('Current account', debitMonths)}
          {(hasCard() || creditMonths.length > 0) && have('Credit card', creditMonths)}
        </dl>
        {closedText(cov) && <p class="note">{gap ? `${shortDate(gap.from)} to ${shortDate(gap.to)} isn't here yet. Add ${gap.from.slice(0, 7) === gap.to.slice(0, 7) ? 'its statement' : 'the statements'} when ${gap.from.slice(0, 7) === gap.to.slice(0, 7) ? "it's" : "they're"} out.` : 'Later days come from your messages.'}</p>}
      </section>
    </div>
  );
}
