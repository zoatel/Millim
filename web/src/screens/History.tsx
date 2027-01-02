// History — "How does this month compare with the others?"
import type { History as HistoryData, MonthRow } from '../api.ts';
import { cairoToday, cur, MON, monthName, whole, wholeSigned } from '../format.ts';
import { Bars } from '../bars.tsx';
import { ChartColumn } from 'lucide-preact';
import { Blank, Empty, Figure, Rows, useApi } from '../ui.tsx';

export function History({ go }: { go: (path: string) => void }) {
  const { data: h, error, reload } = useApi<HistoryData>('history');
  if (!h) return <Blank title="History" error={error} retry={reload} figure />;

  if (!h.months.length) return <div class="screen narrow"><header class="title-row"><h1>History</h1></header><section class="card"><Empty icon={<ChartColumn size={24} aria-hidden="true" />} title="No months yet">They appear here from your first bank message or statement.</Empty></section></div>;
  const months = h.months;
  const current = months.length - 1;
  const income = (m: MonthRow) => Object.values(m.income).reduce((t, v) => t + v, 0);
  const leftOf = (m: MonthRow) => Math.round(income(m) - m.spent - (m.grouped ?? 0));   // grouped one-offs were still money spent
  const mon = (ym: string) => MON[+ym.slice(5, 7) - 1], over = h.usualFrom && h.usualTo ? (h.usualFrom === h.usualTo ? mon(h.usualTo) : `${mon(h.usualFrom)} to ${mon(h.usualTo)}`) : '';   // the months it's worked out from
  const going = months[current].month === cairoToday().slice(0, 7);

  return (
    <div class="screen">
      <header class="title-row"><h1>History</h1></header>

      <section class="card">
        {h.typical > 0 ? <><p class="label">Your usual month</p><Figure value={h.typical} unit={cur()} />
          <p class="status">{over ? `${over}, without one-offs.` : 'Without one-offs.'}{whole(h.average) !== whole(h.typical) && <> With them, <span class="num">{whole(h.average)}</span>.</>}</p></>
          : <p class="hint">Add a statement to see your usual month.</p>}
        <Bars labels={months.map(m => (months.length <= 18 ? MON[+m.month.slice(5, 7) - 1] : m.month.endsWith('-01') ? m.month.slice(0, 4) : ''))} values={months.map(m => Math.round(m.spent))} titles={months.map(m => monthName(m.month))} now={going ? current : undefined} usual={h.typical > 0 ? h.typical : undefined} />
      </section>

      <section class="card phone-only">
        <header class="card-head"><h2>Month by month</h2></header>
        <Rows items={[...months].reverse()} first={6} noun="months">{m => {
          const left = leftOf(m);
          return (
            <li key={m.month}><button class="tx" onClick={() => go(`/activity/${m.month}`)}>
              <span class="tx-main"><span class="name">{monthName(m.month)}</span>
                <span class="sub num">{m.incomplete ? 'A statement is missing' : left < 0 ? <span class="bad-ink">{whole(left)} more than came in</span> : `${whole(left)} left ${going && m === months[current] ? 'so far' : 'over'}`}</span></span>
              <span class="num amount">{wholeSigned(m.spent)}</span>
            </button></li>
          );
        }}</Rows>
      </section>

      <section class="card table-card desk-only">
        <table class="table">
          <thead><tr><th>Month</th><th class="num">Spent</th><th class="num">One-offs</th><th class="num">Household</th><th class="num">Money in</th><th class="num">Left over</th></tr></thead>
          <tbody>
            {[...months].reverse().map(m => {
              const left = leftOf(m);
              return (
                <tr key={m.month} onClick={() => go(`/activity/${m.month}`)} class="clickable">
                  <td><a href={`#/activity/${m.month}`}>{monthName(m.month)}</a>{m.incomplete && <span class="meta"> a statement is missing</span>}</td>
                  <td class="num">{wholeSigned(m.spent)}</td>
                  <td class="num">{m.oneOff ? wholeSigned(m.oneOff) : <span class="zero">—</span>}</td>
                  <td class="num">{m.household ? wholeSigned(m.household) : <span class="zero">—</span>}</td>
                  <td class="num">{wholeSigned(income(m))}</td>
                  <td class={`num ${left < 0 ? 'bad-ink' : ''}`}>{wholeSigned(left)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
