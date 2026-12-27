// Investments — "What are my shares worth now?"
import { config } from '../../../src/config.ts';
import { cur } from '../format.ts';
import { useState } from 'preact/hooks';
import { api, type Summary } from '../api.ts';
import { money, signed, whole } from '../format.ts';
import { ask, Avatar, Blank, Empty, Figure, Sheet, toast, useApi } from '../ui.tsx';
import { RefreshCw, TrendingUp } from 'lucide-preact';

type Position = Summary['investments']['positions'][number] & { market?: string; since?: string; priceAt?: string };

export function Investments({ onChange }: { onChange: () => void }) {
  const { data: s, error, reload } = useApi<Summary>('summary');
  const [editing, setEditing] = useState<Position | 'new' | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  if (!s) return <Blank title="Investments" error={error} retry={reload} figure />;
  const refresh = async () => { setRefreshing(true); try { const r = await api<{ updated: string[] }>('prices/refresh', { body: {} }); toast(r.updated.length ? 'Prices are up to date' : 'No prices found'); reload(); onChange(); } catch (x) { toast(`Couldn't refresh: ${(x as Error).message}`); } setRefreshing(false); };
  const inv = s.investments, positions = inv.positions as Position[];

  return (
    <div class="screen narrow">
      <header class="title-row">
        <h1>Investments</h1>
        <button class="btn" onClick={() => setEditing('new')}>Add</button>
      </header>
      <section class="card">
        {!positions.length ? <Empty icon={<TrendingUp size={24} aria-hidden="true" />} hue={152} title="No shares yet">Add one with how many you have and what you paid.</Empty> : <>
          <div class="with-action"><p class="label">Worth now</p>
            <button class="icon-btn" aria-label="Refresh prices" disabled={refreshing} onClick={refresh}><RefreshCw size={17} class={refreshing ? 'spinning' : ''} /></button></div>
          <Figure value={inv.value} unit={cur()} />
          <p class={`status ${inv.pl < 0 ? 'bad' : 'good'}`}><span class="num">{whole(inv.pl)}</span> {inv.pl < 0 ? 'less' : 'more'} than you paid</p>
          <ul class="rows">
            {positions.map(p => (
              <li key={p.symbol}><button class="tx" onClick={() => setEditing(p)}>
                <Avatar name={p.symbol} size={36} />
                <span class="tx-main"><span class="name">{p.symbol}</span><span class="sub num">{whole(p.shares)} shares{p.price != null ? ` at ${money(p.price)}` : ''}</span></span>
                <span class="amount-col"><span class="num w500">{p.value != null ? money(p.value) : '—'}</span>
                  {p.plPct != null && <span class={`num sub ${p.plPct < 0 ? 'bad-ink' : 'good-ink'}`}>{signed(p.plPct, v => Math.abs(v).toFixed(1))}%</span>}</span>
              </button></li>
            ))}
          </ul>
        </>}
      </section>
      {positions.length > 0 && <p class="note">Prices update after each trading day.</p>}
      {editing && <EditHolding p={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); onChange(); toast('Saved'); }} />}
    </div>
  );
}

function EditHolding({ p, onClose, onSaved }: { p: Position | null; onClose: () => void; onSaved: () => void }) {
  const [symbol, setSymbol] = useState(p?.symbol ?? '');
  const [shares, setShares] = useState(p ? String(p.shares) : '');
  const [avgCost, setAvgCost] = useState(p ? String(p.avgCost) : '');
  const [price, setPrice] = useState(p?.price != null ? String(p.price) : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await f(); onSaved(); } catch (x) { setErr(String((x as Error).message)); setBusy(false); } };
  const n = (v: string) => Number(v.replace(/,/g, ''));
  return (
    <Sheet title={p ? p.symbol : 'Add a holding'} onClose={onClose} footer={<>
      {p && <button class="btn ghost danger" disabled={busy} onClick={async () => await ask({ title: `Remove ${p.symbol}?`, text: 'It leaves your net worth. You can add it again.', yes: 'Remove', danger: true }) && run(() => api(`holdings?symbol=${encodeURIComponent(p.symbol)}`, { method: 'DELETE' }))}>Remove</button>}
      <span class="grow" />
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || !symbol.trim() || !(n(shares) > 0) || !(n(avgCost) > 0)}
        onClick={() => run(() => api('holdings', { body: { symbol: symbol.trim(), market: p?.market ?? config().prices.market, shares: n(shares), avgCost: n(avgCost), ...(n(price) > 0 ? { price: n(price) } : {}), ...(p?.since ? { since: p.since } : {}) } }))}>Save</button>
    </>}>
      {!p && <label class="field"><span>Symbol</span><input class="control" value={symbol} placeholder="e.g. COMI" onInput={e => setSymbol((e.target as HTMLInputElement).value)} /></label>}
      <label class="field"><span>Shares</span><input class="control num" inputMode="decimal" value={shares} onInput={e => setShares((e.target as HTMLInputElement).value)} /></label>
      <label class="field"><span>Average cost per share ({cur()})</span><input class="control num" inputMode="decimal" value={avgCost} onInput={e => setAvgCost((e.target as HTMLInputElement).value)} /></label>
      <label class="field"><span>Price now ({cur()})</span><input class="control num" inputMode="decimal" value={price} onInput={e => setPrice((e.target as HTMLInputElement).value)} />
        {n(shares) > 0 && n(price) > 0 && n(avgCost) > 0 && <span class="hint">Worth <span class="num">{money(n(shares) * n(price))}</span>, <span class="num">{signed(n(shares) * (n(price) - n(avgCost)))}</span> against what you paid.</span>}</label>
      {err && <p class="error-line">{err}</p>}
    </Sheet>
  );
}
