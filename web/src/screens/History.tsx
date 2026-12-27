// History — "How does this month compare with the others?"
import { cur } from '../format.ts';
import { api, type History as HistoryData } from '../api.ts';
import { MINUS, MON, monthName, whole } from '../format.ts';
import { Bars } from '../bars.tsx';
import { Blank, Figure, Rows, useApi, EmptyLine } from '../ui.tsx';

export function History({ go }: { go: (path: string) => void }) {
  const { data: h, error, reload } = useApi<HistoryData>('history');
  if (!h) return <Blank title="History" error={error} retry={reload} figure />;

  if (!h.months.length) return <div class="screen"><header class="title-row"><div><h1>History</h1></div></header><section class="card"><EmptyLine>Your months show up here, from your first bank message or statement.</EmptyLine></section></div>;
  const months = h.months;
  const current = months.length - 1;
  const income = (m: HistoryData['months'][number]) => Object.values(m.income).reduce((t, v) => t + v, 0);

  return (
    <div class="screen">
      <header class="title-row"><h1>History</h1></header>

      <section class="card">
        {h.typical > 0 ? <><p class="label">Your usual month</p><Figure value={h.typical} unit={cur()} />
          <p class="status">{whole(h.average) === whole(h.typical) ? 'No one-offs so far.' : <>Without one-offs. With them, <span class="num">{whole(h.average)}</span>.</>}</p></>
          : <p class="hint">Add a statement to see your usual month.</p>}
        <Bars labels={months.map(m => MON[+m.month.slice(5, 7) - 1])} values={months.map(m => Math.round(m.spent))} now={months[current].month === h.updatedAt.slice(0, 7) ? current : undefined} usual={h.typical > 0 ? h.typical : undefined} />
      </section>

      <section class="card phone-only">
        <header class="card-head"><h2>Month by month</h2></header>
        <Rows items={[...months].reverse()} first={6} noun="months">{m => {
          const left = income(m) - m.spent - (m.grouped ?? 0);
          return (
            <li key={m.month}><button class="tx" onClick={() => go(`/activity/${m.month}`)}>
              <span class="tx-main"><span class="name">{monthName(m.month)}</span>
                <span class="sub num">{m.incomplete ? 'A statement is missing' : left < 0 ? <span class="bad-ink">{whole(left)} more than came in</span> : `${whole(left)} left over`}</span></span>
              <span class="num amount">{whole(m.spent)}</span>
            </button></li>
          );
        }}</Rows>
      </section>

      <section class="card table-card desk-only">
        <table class="table">
          <thead><tr><th>Month</th><th class="num">Spent</th><th class="num">One-offs</th><th class="num">Household</th><th class="num">Money in</th><th class="num">Left over</th></tr></thead>
          <tbody>
            {[...months].reverse().map(m => {
              const left = income(m) - m.spent - (m.grouped ?? 0);   // grouped one-offs were still money spent
              return (
                <tr key={m.month} onClick={() => go(`/activity/${m.month}`)} class="clickable">
                  <td>{monthName(m.month)}{m.incomplete && <span class="meta"> partly</span>}</td>
                  <td class="num">{whole(m.spent)}</td>
                  <td class="num">{m.oneOff ? whole(m.oneOff) : <span class="zero">—</span>}</td>
                  <td class="num">{m.household ? whole(m.household) : <span class="zero">—</span>}</td>
                  <td class="num">{whole(income(m))}</td>
                  <td class={`num ${left < 0 ? 'bad-ink' : ''}`}>{left < 0 ? MINUS : ''}{whole(left)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
