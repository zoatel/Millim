// Statements — "Close a month with the bank's own numbers."
// The PDF is read here, on your device (pdf.js), checked against its own totals, merged with the
// statements already stored, and the months are closed in the browser; the Worker only stores the result.
import { useMemo, useState } from 'preact/hooks';
import { config, hasCard, idOf, inUse } from '../../../src/config.ts';
import { missingDays } from '../../../src/live/compute.ts';
import { combineStatements } from '../../../src/statements/read.ts';
import { api } from '../api.ts';
import { cur, shortDate, monthName, whole } from '../format.ts';
import { closedText, planClose, readFiles, saveClose, shortSpan, StatementPicker, storeFrom, type CloseInputs, type Picked } from '../statementFiles.tsx';
import { Blank, toast, useApi } from '../ui.tsx';

export function Statements({ onDone }: { onDone: () => void }) {
  const { data: inputs, error, loading, reload } = useApi<CloseInputs>('close/inputs');
  const [picked, setPicked] = useState<Picked[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const reading = picked.some(p => p.state === 'reading');
  const { plan, notes, failed } = useMemo(() => {
    const none = { plan: null, notes: [] as string[], failed: '' };
    if (!inputs || loading || reading || !picked.length) return none; // months are only worked out from fresh data
    const store = storeFrom(inputs.statements), digits = (kind: string) => inUse().find(a => a.kind === kind)?.numbers;
    const c = combineStatements(readFiles(picked), { current: digits('current'), credit: digits('credit') }, { debit: Object.keys(store.debit), credit: Object.keys(store.credit) });
    if (!Object.keys(c.debit).length && !c.credit.length) return { ...none, notes: c.notes };
    try { return { plan: planClose(inputs, c), notes: c.notes, failed: '' }; }
    catch (x) { return { ...none, notes: c.notes, failed: `These months couldn't be closed: ${(x as Error).message}` }; }
  }, [inputs, loading, picked, reading]);

  if (!inputs) return <Blank title="Statements" error={error} retry={reload} />;
  const store = storeFrom(inputs.statements);
  const debitMonths = Object.keys(store.debit).sort(), creditMonths = Object.keys(store.credit).sort();

  const commit = async () => {
    if (!plan) return;
    setBusy(true); setErr(null);
    try {
      const r = await saveClose(plan);
      setMsg(`Done: ${whole(r.frozen)} entries are now final, up to ${closedText(r.coverage)}.`);
      setPicked([]); reload(); onDone(); toast('Your months are added');
    } catch (x) { setErr(String((x as Error).message)); }
    setBusy(false);
  };

  const cov = inputs.coverage, gap = missingDays(inputs);
  return (
    <div class="screen narrow">
      <header class="title-row">
        <div>
          <h1>Statements</h1>
          <p class="subline">{closedText(cov) ? <>Closed up to {closedText(cov)}. {gap ? `${shortDate(gap.from)} to ${shortDate(gap.to)} is missing until you add the statements for those days. After that, numbers come from SMS.` : 'After that, numbers come from SMS.'}</> : 'No months closed yet. A statement adds your history, and makes its months final.'}</p>
        </div>
      </header>

      <section class="card">
        <header class="card-head"><h2>Add a statement</h2></header>
        <StatementPicker picked={picked} onChange={f => { setMsg(null); setPicked(f); }} disabled={busy}
          hint={`PDFs from ${config().bank} Online Banking. They stay on this device.`} />
        {notes.map(n => <p class="note" key={n}>{n}</p>)}
        {plan && (
          <div class="plan">
            <h3>What will change</h3>
            <dl class="kv">
              {(['current', 'credit'] as const).filter(k => plan.result.coverage[idOf(k)]).map(k => (
                <div key={k}><dt>{k === 'current' ? 'Account' : 'Card'} closed up to</dt><dd>{cov[idOf(k)] && cov[idOf(k)] !== plan.result.coverage[idOf(k)] ? `${shortDate(cov[idOf(k)])} → ` : ''}<b>{shortDate(plan.result.coverage[idOf(k)])}</b></dd></div>
              ))}
              <div><dt>Final entries</dt><dd class="num">{whole(plan.result.frozen.length)}</dd></div>
              <div><dt>Usual month afterwards</dt><dd class="num">{whole(plan.result.stats.typical)} {cur()}</dd></div>
            </dl>
            <p class="meta-line">The bank's own lines replace the messages for those days. Your edits stay.</p>
            <div class="row-actions"><button class="btn primary" disabled={busy} onClick={commit}>{busy ? 'Adding…' : 'Add these months'}</button></div>
          </div>
        )}
        {msg && <p class="ok-line">{msg}</p>}
        {(err || failed) && <p class="error-line">{err || failed}</p>}
      </section>

      <section class="card">
        <header class="card-head"><h2>Already added</h2></header>
        <dl class="kv">
          <div><dt>Current account</dt><dd>{debitMonths.length ? shortSpan(debitMonths) : '—'}</dd></div>
          {(hasCard() || creditMonths.length > 0) && <div><dt>Credit card</dt><dd>{creditMonths.length ? shortSpan(creditMonths) : '—'}</dd></div>}
        </dl>
      </section>
    </div>
  );
}
