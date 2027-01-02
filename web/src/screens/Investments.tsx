// Investments — "What is everything I hold worth now?"
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Banknote, Bitcoin, ChartPie, ChevronRight, RefreshCw, ScrollText, Search, Shapes, TrendingUp, X } from 'lucide-preact';
import { Fragment, type ComponentChildren } from 'preact';
import { COINS, CURRENCIES, gramPrice, holdingName, KINDS, keysOf, PURITIES, SHOPS, typedKey, valuePositions, type Gaps, type Holding, type Kind, type PaidWith, type Position, type Price, type Prices } from '../../../src/assets/holdings.ts';
import { MARKETS, SHOP_SOURCE, type Found } from '../../../src/assets/quotes.ts';
import { config } from '../../../src/config.ts';
import { amountIn } from '../amount.ts';
import { api, loaded, type Payment, type Summary } from '../api.ts';
import { cairoToday, cur, dayShort, money, MON, shortDate, signed, whole } from '../format.ts';
import { ask, Avatar, Blank, Empty, EmptyLine, ErrorLine, Figure, Rows, Seg, Sheet, SkeletonRows, Tile, toast, useApi } from '../ui.tsx';

// ---------- how each kind looks ----------
/** A bar of gold, or of silver. */
const Bar = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 18.5 5 11.5h9l2.5 7zM5 11.5l4-5h9l-4 5M18 6.5l3.5 7-5 5" /></svg>
);
const LOOK: Record<Kind, { name: string; hue?: number; icon: (size: number) => ComponentChildren }> = {
  share: { name: 'Shares', hue: 152, icon: size => <TrendingUp size={size} strokeWidth={1.8} aria-hidden="true" /> },
  gold: { name: 'Gold', hue: 45, icon: size => <Bar size={size} /> },
  silver: { name: 'Silver', icon: size => <Bar size={size} /> },
  cash: { name: 'Cash', hue: 100, icon: size => <Banknote size={size} strokeWidth={1.8} aria-hidden="true" /> },
  crypto: { name: 'Crypto', hue: 28, icon: size => <Bitcoin size={size} strokeWidth={1.8} aria-hidden="true" /> },
  fund: { name: 'Fund', hue: 255, icon: size => <ChartPie size={size} strokeWidth={1.8} aria-hidden="true" /> },
  certificate: { name: 'Certificate', hue: 190, icon: size => <ScrollText size={size} strokeWidth={1.8} aria-hidden="true" /> },
  other: { name: 'Other', hue: 14, icon: size => <Shapes size={size} strokeWidth={1.8} aria-hidden="true" /> },
};
const KindTile = ({ kind }: { kind: Kind }) => <span class={`ic${LOOK[kind].hue === undefined ? ' plain' : ''}`} style={{ '--h': LOOK[kind].hue ?? 0 } as Record<string, number>}>{LOOK[kind].icon(18)}</span>;

/** Its prices may be used when it's named, with a link (src/assets/quotes.ts). */
const Credit = () => <a href={SHOP_SOURCE.link} target="_blank" rel="noopener noreferrer">{SHOP_SOURCE.name}</a>;

// ---------- in words ----------
const COUNT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 8 });
/** A price: two decimals, and more for what is worth less than one. */
const priced = (n: number) => (n > 0 && n < 1 ? COUNT.format(Number(n.toPrecision(3))) : money(n));
const inSentence = (at: string) => { const d = dayShort(at.slice(0, 10), cairoToday()); return d.endsWith('day') ? d.toLowerCase() : d; };
const monthOf = (day: string) => `${MON[+day.slice(5, 7) - 1]} ${day.slice(0, 4)}`;
const daysSince = (at: string) => (Date.parse(cairoToday()) - Date.parse(at.slice(0, 10))) / 864e5;
const typedPrice = (k: Kind) => k === 'fund' || k === 'other';
const purityName = (kind: Kind, n: number) => (kind === 'gold' ? `${n}K` : String(n));

const nameOf = (p: Position) => holdingName(p) || LOOK[p.kind].name;
/** One quiet fact about it. A price that hasn't moved for a while says from when it is. */
function factOf(p: Position): string {
  const n = COUNT.format(p.shares), at = p.price == null ? '' : ` at ${priced(p.price)}${p.currency ? ` ${p.currency}` : ''}`;
  const old = p.priceAt && daysSince(p.priceAt) > (typedPrice(p.kind) ? 35 : 5) ? `, ${shortDate(p.priceAt)}` : '';
  switch (p.kind) {
    case 'gold': case 'silver': return `${n} g${at}${old}`;
    case 'cash': return p.symbol === cur() ? CURRENCIES[p.symbol] ?? p.symbol : `${n} ${p.symbol}${at}${old}`;
    case 'crypto': return `${n} ${p.symbol}${at}${old}`;
    case 'fund': return `${n} ${p.shares === 1 ? 'unit' : 'units'}${at}${old}`;
    case 'certificate': return p.until && p.until <= cairoToday() ? `Ended ${shortDate(p.until)}` : [p.rate ? `${COUNT.format(p.rate)}% a year` : '', p.until ? `ends ${monthOf(p.until)}` : ''].filter(Boolean).join(', ') || 'Certificate';
    case 'other': return `${p.currency ? `${money(p.price ?? 0)} ${p.currency}, ` : ''}${p.priceAt ? `as of ${inSentence(p.priceAt)}` : ''}`;
    default: return `${n} ${p.shares === 1 ? 'share' : 'shares'}${at}${old}`;
  }
}
/** "243 more than you paid" */
const than = (pl: number, more = '') => { const n = Math.round(pl); return n ? <><span class="num">{whole(n)}</span> {n < 0 ? 'less' : 'more'} than you paid{more}</> : <>The same as you paid{more}</>; };

/** `start`: the one to open, from a payment that bought it. */
export function Investments({ start, onChange }: { start?: string; onChange: () => void }) {
  const { data: s, error, reload } = useApi<Summary>('summary');
  const [editing, setEditing] = useState<Position | 'new' | null>(null);
  const [refreshing, setRefreshing] = useState(false), [opened, setOpened] = useState(!start);
  if (!s) return <Blank title="Investments" error={error} retry={reload} figure />;
  if (!opened) { setOpened(true); setEditing(s.investments.positions.find(p => p.id === start) ?? null); }
  const refresh = async () => { setRefreshing(true); try { const r = await api<{ updated: string[] }>('prices/refresh', { body: {} }); toast(r.updated.length ? 'Prices are up to date' : 'No prices found'); reload(); onChange(); } catch (x) { toast((x as Error).message); } setRefreshing(false); };
  const inv = s.investments, worth = (p: Position) => p.value ?? p.cost ?? 0, positions = [...inv.positions].sort((a, b) => worth(b) - worth(a));
  const market = positions.filter(p => p.priceAt && !typedPrice(p.kind)), paidFor = positions.filter(p => p.cost != null).length, change = Math.round(inv.pl), latest = market.map(p => p.priceAt!).sort().at(-1);

  return (
    <div class="screen narrow">
      <header class="title-row">
        <h1>Investments</h1>
        <button class="btn" onClick={() => setEditing('new')}>Add</button>
      </header>
      <section class="card">
        {!positions.length ? <Empty icon={<TrendingUp size={24} aria-hidden="true" />} hue={152} title="Nothing here yet">Add your shares, gold, dollars or certificates, and see what they're worth.</Empty> : <>
          <div class="with-action"><p class="label">Worth now</p>
            {positions.some(p => keysOf(p).length > 0) && <button class="icon-btn" aria-label="Refresh prices" disabled={refreshing} onClick={refresh}><RefreshCw size={17} class={refreshing ? 'spinning' : ''} /></button>}</div>
          <Figure value={inv.value} unit={cur()} />
          {positions.some(p => p.pl != null) ? <p class={`status ${change < 0 ? 'bad' : change > 0 ? 'good' : ''}`}>{than(inv.pl, paidFor < positions.length ? `, for ${paidFor} of ${positions.length}` : '')}</p>
            : positions.some(p => p.value == null) && <p class="status">What you paid. There is no price yet.</p>}
          <Rows items={positions} first={8} noun="holdings">{p => (
            <li key={p.id}><button class="tx" onClick={() => setEditing(p)}>
              {p.kind === 'share' ? <Avatar name={p.symbol} size={36} /> : <KindTile kind={p.kind} />}
              <span class="tx-main"><span class="name" dir="auto">{nameOf(p)}</span><span class="sub num">{factOf(p)}</span></span>
              <span class="amount-col"><span class="num w500">{p.value == null && p.cost == null ? '—' : money(worth(p))}</span>
                {p.value == null ? <span class="sub">{p.cost == null ? 'no price yet' : 'what you paid'}</span> : p.plPct != null && <span class={`num sub ${p.plPct < 0 ? 'bad-ink' : 'good-ink'}`}>{signed(p.plPct, v => Math.abs(v).toFixed(1))}%</span>}</span>
            </button></li>
          )}</Rows>
        </>}
      </section>
      {latest && <p class="note">Prices from {inSentence(latest)}. They update once a day.{positions.some(p => p.shops) && <> Gold is from <Credit />.</>}</p>}
      {editing && <HoldingSheet key={editing === 'new' ? 'new' : editing.id} p={editing === 'new' ? null : editing} held={inv.positions} onOpen={setEditing} onClose={() => setEditing(null)}
        onSaved={words => { setEditing(null); reload(); onChange(); toast(words); }} />}
    </div>
  );
}

// ---------- adding one, or changing it ----------
interface Form { symbol: string; market: string; name: string; currency: string; count: string; avg: string; paid: string; price: string; purity: number; rate: string; until: string;
  /** What a shop pays for a gram: being typed (null: not touched), or back to the world price. */
  gram: string | null; world: boolean;
  /** The payments that bought it. */
  pay: PaidWith[] }
const n = (s: string) => (s.trim() ? amountIn(s) : 0);
const digits = (x?: number) => (x ? COUNT.format(x) : '');
/** The kinds that are in a currency of their own. (A coin's is only its price's.) */
const OWN_MONEY: Kind[] = ['share', 'certificate', 'other'];
const asForm = (p: Position): Form => ({
  symbol: p.symbol, market: p.market ?? '', name: p.name ?? '', currency: (OWN_MONEY.includes(p.kind) && p.currency) || cur(), count: digits(p.shares), avg: digits(p.avgCost), paid: digits(p.paid),
  price: typedPrice(p.kind) ? digits(p.price) : '', purity: p.purity ?? 0, rate: digits(p.rate), until: p.until ?? '', gram: null, world: false, pay: p.payments ?? [],
});
const blank = (kind: Kind): Form => ({ symbol: kind === 'cash' ? (cur() === 'USD' ? 'EUR' : 'USD') : kind === 'crypto' ? 'BTC' : '', market: config().prices.market, name: '', currency: cur(), count: '', avg: '', paid: '', price: '', purity: kind === 'gold' ? 21 : PURITIES.silver[0], rate: '', until: '', gram: null, world: false, pay: [] });

interface Market { prices: Prices; gaps: Gaps }
/** What the market says these are worth. Without an answer the sheet works all the same. `typing`: wait for the whole name. */
function usePrices(keys: string[], kept: boolean, typing: boolean) {
  const path = keys.length ? `prices?keys=${encodeURIComponent(keys.join())}${kept ? '&kept=1' : ''}` : '';
  const [s, set] = useState<{ path: string; data: Market | null }>({ path: '', data: null });
  useEffect(() => {
    if (!path) return;
    let on = true;
    const t = setTimeout(() => api<Market>(path).catch(() => null).then(data => { if (on) set({ path, data }); }), typing ? 400 : 0);
    return () => { on = false; clearTimeout(t); };
  }, [path]);
  return { data: (path && s.path === path ? s.data : null) ?? loaded<Market>(path) ?? null, loading: !!path && s.path !== path };
}

function HoldingSheet({ p, held, onOpen, onClose, onSaved }: { p: Position | null; held: Position[]; onOpen: (p: Position) => void; onClose: () => void; onSaved: (words: string) => void }) {
  const [kind, setKind] = useState<Kind | null>(p?.kind ?? null);
  const [f, setF] = useState<Form>(() => (p ? asForm(p) : blank('share')));
  const [chosen, setChosen] = useState<Found | 'typed' | null>(null);     // the share, once it's found
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const [picking, setPicking] = useState(false), sum = useRef('');      // choosing a payment; and the amount that the chosen ones filled in
  const step = !kind ? 'kinds' : kind === 'share' && !p && !chosen ? 'find' : picking ? 'pay' : 'form', first = useRef(true);
  // the button that was tapped is gone: the next step gets the focus (and the search its keyboard)
  useLayoutEffect(() => { if (first.current) { first.current = false; return; } document.querySelector<HTMLElement>(step === 'find' ? '.sheet input[type="search"]' : '.sheet')?.focus({ preventScroll: true }); }, [step]);
  const set = (x: Partial<Form>) => { setF(was => ({ ...was, ...x })); setErr(null); };
  const run = async (words: string, act: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await act(); onSaved(words); } catch (x) { setErr((x as Error).message); setBusy(false); } };

  // what it would be, as typed so far
  const draft: Holding | null = kind && {
    id: p?.id ?? 'new', kind, symbol: f.symbol.trim().toUpperCase(), market: f.market, shares: kind === 'other' ? 1 : n(f.count) || 0, avgCost: kind === 'share' ? n(f.avg) || 0 : 0, purity: f.purity,
    ...(n(f.paid) > 0 ? { paid: n(f.paid) } : {}), ...(f.currency !== cur() ? { currency: f.currency } : {}), ...(n(f.rate) > 0 ? { rate: n(f.rate) } : {}),
  };
  const keys = draft && (step === 'form' || step === 'pay') && !(kind === 'share' && !draft.symbol) && !(chosen === 'typed') ? keysOf(draft) : [];
  const { data: market, loading } = usePrices(keys, !!p, kind === 'crypto' && !(f.symbol in COINS));
  const metal = kind === 'gold' || kind === 'silver' ? kind : null, gaps = market?.gaps ?? {}, prices: Prices = { ...market?.prices };
  if (draft && n(f.price) > 0) prices[typedKey(draft)] = { price: n(f.price), at: cairoToday(), ...(draft.currency ? { currency: draft.currency } : {}) };
  const world = metal ? gramPrice(metal, f.purity, prices) : undefined, typedGram = f.gram !== null && n(f.gram) > 0 ? n(f.gram) : 0;
  const gap = metal && !f.world && f.gram === null ? gaps[metal] : undefined;
  const asked: Gaps = !metal ? gaps : typedGram && world ? { [metal]: { ratio: typedGram / world, at: cairoToday() } } : gap ? { [metal]: gap } : {};
  const now = draft && (step === 'form' || step === 'pay') ? valuePositions([draft], prices, asked).positions[0] : null;

  const need = !kind ? [] : kind === 'share' ? [f.symbol.trim(), n(f.count), n(f.avg)] : kind === 'fund' ? [f.name.trim(), n(f.count), n(f.price)] : kind === 'other' ? [f.name.trim(), n(f.price)] : kind === 'certificate' ? [f.name.trim(), n(f.count)] : [n(f.count)];
  const numbers = [f.count, f.avg, f.paid, f.price, f.rate, f.gram ?? ''].every(x => !x.trim() || n(x) >= 0);      // not a word, and nothing below zero
  const changed = !p || JSON.stringify(f) !== JSON.stringify(asForm(p));
  const save = () => run(p ? 'Saved' : 'Added', () => api('holdings', { body: {
    ...(p ? { id: p.id } : {}), kind, symbol: f.symbol.trim(), market: f.market, name: f.name.trim(), shares: n(f.count), avgCost: n(f.avg), paid: n(f.paid) || null, purity: f.purity,
    ...(kind === 'share' ? (chosen && chosen !== 'typed' ? { currency: chosen.currency } : {}) : { currency: f.currency }), rate: n(f.rate) || null, until: f.until || null,
    ...(n(f.price) > 0 && (!typedPrice(kind!) || !p || n(f.price) !== p.price || f.currency !== (p.currency ?? cur())) ? { price: n(f.price) } : {}), ...(metal && (f.world || f.gram !== null) ? { gram: typedGram || null } : {}),
    ...(JSON.stringify(f.pay) !== JSON.stringify(p?.payments ?? []) ? { payments: f.pay } : {}),
  } }));
  // what the chosen payments come to is what was paid, unless you typed that yourself
  const total = (pay: PaidWith[]) => Math.round(pay.reduce((t, x) => t + x.amount, 0) * 100) / 100;
  const setPay = (pay: PaidWith[]) => {
    const at = kind === 'share' || (kind === 'certificate' && f.currency !== cur()) ? null : kind === 'certificate' || (kind === 'cash' && f.symbol === cur()) ? 'count' as const : 'paid' as const, mine = at && (!f[at].trim() || f[at] === sum.current);
    if (mine) sum.current = digits(total(pay));
    set({ pay, ...(mine ? { [at]: sum.current } : {}) }); setPicking(false);
  };
  const remove = async () => await ask({ title: `Remove ${nameOf(p!)}?`, text: p!.payments?.length ? `It leaves your net worth. What you paid for it still isn't counted as spending.` : 'It leaves your net worth. You can add it again.', yes: 'Remove', danger: true }) && run('Removed', () => api(`holdings?id=${encodeURIComponent(p!.id)}`, { method: 'DELETE' }));
  const back = () => { setErr(null); if (picking) setPicking(false); else if (chosen) setChosen(null); else setKind(null); };

  const text = (key: 'count' | 'avg' | 'paid' | 'price' | 'rate', label: ComponentChildren, unit: ComponentChildren, hint?: ComponentChildren) => (
    <label class="field"><span>{label}</span><span class="amount-input"><input class="control num" inputMode="decimal" autoComplete="off" value={f[key]} onInput={e => set({ [key]: (e.target as HTMLInputElement).value })} /><span class={`unit${typeof unit === 'string' && unit.length > 6 ? ' wide' : ''}`}>{unit}</span></span>{hint && <span class="hint">{hint}</span>}</label>
  );
  const paid = text('paid', <>What you paid in all <span class="may">optional</span></>, cur());
  const inMoney = (key: 'count' | 'price', label: string, value: string, change: (c: string) => void) => (
    <div class="field"><span id={`l-${key}`}>{label}</span><span class="amount-input with-pick"><input class="control num" inputMode="decimal" autoComplete="off" aria-labelledby={`l-${key}`} value={f[key]} onInput={e => set({ [key]: (e.target as HTMLInputElement).value })} />
      <select class="control unit-pick" aria-label="Currency" value={value} onChange={e => change((e.target as HTMLSelectElement).value)}>{[...new Set([cur(), ...Object.keys(CURRENCIES)])].map(c => <option key={c} value={c}>{c}</option>)}</select></span></div>
  );
  const naming = (label: string, example: string) => <label class="field"><span>{label}</span><input class="control" autoComplete="off" maxLength={40} dir="auto" placeholder={example} value={f.name} onInput={e => set({ name: (e.target as HTMLInputElement).value })} /></label>;
  const unit = f.currency || cur(), atHome = kind === 'cash' && f.symbol === cur(), bought = <BoughtWith label={atHome ? 'Taken out with' : 'Bought with'} pay={f.pay} cost={now?.cost} id={p?.id} onPick={() => setPicking(true)} onRemove={i => setPay(f.pay.filter((_, k) => k !== i))} />;

  return (
    <Sheet title={step === 'pay' ? (atHome ? 'Which payment was it?' : 'Which payment bought it?') : p ? nameOf(p) : step === 'kinds' ? 'What do you have?' : step === 'find' ? 'Which share?' : chosen && chosen !== 'typed' ? chosen.symbol : LOOK[kind!].name} onClose={onClose} footer={step === 'kinds' ? undefined : <>
      {p && !picking ? <button class="btn ghost danger" disabled={busy} onClick={remove}>Remove</button> : <button class="btn ghost" disabled={busy} onClick={back}>Back</button>}
      <span class="grow" />
      {step === 'form' && <button class="btn primary" disabled={busy || need.some(x => !x) || !numbers || !changed} onClick={save}>{busy ? 'Saving…' : p ? 'Save' : 'Add'}</button>}
    </>}>
      <Fragment key={`${step}${kind}`}>
        {step === 'kinds' && <div class="picks cats" role="group" aria-label="Kinds">{KINDS.map(k => (
          <button type="button" key={k} class="pick" onClick={() => { setKind(k); setF(blank(k)); }}><KindTile kind={k} /><span>{LOOK[k].name}</span></button>))}</div>}

        {step === 'find' && <FindShare held={held} onHeld={onOpen} onPick={x => { setChosen(x); set({ symbol: x.symbol, market: x.market, name: x.name, currency: x.currency }); }} onType={symbol => { setChosen('typed'); set({ symbol, market: config().prices.market, currency: cur() }); }} />}

        {step === 'pay' && <PickPayment taken={f.pay} id={p?.id} about={(now?.cost ?? 0) - total(f.pay)} onPick={x => setPay([...f.pay, { date: x.date, amount: x.amount }])} />}

        {step === 'form' && <>
          {kind === 'share' && <>
            {chosen === 'typed' ? <div class="field-row">
              <label class="field"><span>Symbol</span><input class="control" autoCapitalize="characters" autoComplete="off" spellcheck={false} maxLength={20} value={f.symbol} onInput={e => set({ symbol: (e.target as HTMLInputElement).value })} /></label>
              <label class="field"><span>Market</span><select class="control" value={f.market} onChange={e => { const m = (e.target as HTMLSelectElement).value; set({ market: m, currency: MARKETS[m]?.[1] ?? cur() }); }}>
                {[...new Set([config().prices.market, ...Object.keys(MARKETS)])].map(m => <option key={m} value={m}>{m}{MARKETS[m] ? `, ${MARKETS[m][0]}` : ''}</option>)}</select></label>
            </div> : <p class="intro about">{f.name}{now?.price != null && <>{f.name ? ', at ' : 'One is '}<span class="num">{priced(now.price)}</span> {unit}{f.name ? '' : ' now.'}</>}</p>}
            {text('count', 'How many', 'shares')}
            {text('avg', 'What each one cost you, on average', unit)}
            {bought}
            {(chosen === 'typed' || (!loading && (now?.price == null || daysSince(now.priceAt!) > 5)) || n(f.price) > 0) && text('price', 'What one is worth now', unit)}
          </>}

          {metal && <>
            <div class="field"><span>{metal === 'gold' ? 'Karat' : 'Purity'}</span><Seg label={metal === 'gold' ? 'Karat' : 'Purity'} value={String(f.purity)} options={PURITIES[metal].map(x => ({ id: String(x), name: purityName(metal, x) }))} onChange={x => set({ purity: Number(x) })} /></div>
            {text('count', 'Weight', 'grams', metal === 'gold' && !p ? 'A gold pound is 8 grams of 21K.' : undefined)}
            {paid}{bought}
            <GramPrice kind={metal} purity={f.purity} world={world} gap={gap} shop={metal === 'gold' ? prices[SHOPS] : undefined} loading={loading && !market} typed={f.gram} onType={gram => set({ gram, world: false })} onWorld={() => set({ gram: null, world: true })} />
          </>}

          {kind === 'cash' && <>{p ? text('count', 'How much', f.symbol) : inMoney('count', 'How much', f.symbol, c => set({ symbol: c }))}{f.symbol !== cur() && paid}{bought}</>}

          {kind === 'crypto' && <>
            {!p && <label class="field"><span>Coin</span><select class="control" value={f.symbol in COINS ? f.symbol : ''} onChange={e => set({ symbol: (e.target as HTMLSelectElement).value })}>{Object.entries(COINS).map(([c, name]) => <option key={c} value={c}>{name === c ? c : `${name} (${c})`}</option>)}<option value="">Another one…</option></select></label>}
            {!p && !(f.symbol in COINS) && <label class="field"><span>Its short name</span><input class="control" autoCapitalize="characters" autoComplete="off" spellcheck={false} maxLength={12} placeholder="For example: LTC" value={f.symbol} onInput={e => set({ symbol: (e.target as HTMLInputElement).value })} /></label>}
            {text('count', 'How much', f.symbol.toUpperCase())}{paid}{bought}
          </>}

          {kind === 'fund' && <>{naming('Name', 'The name of the fund')}{text('count', 'How many units', 'units')}{text('price', 'What one unit is worth now', cur(), "Millim can't look this one up. Change it here when it changes.")}{paid}{bought}</>}

          {kind === 'certificate' && <>{naming('Name', 'The bank, or what you call it')}{inMoney('count', 'Amount', unit, c => set({ currency: c }))}
            <div class="field-row">{text('rate', <>Interest <span class="may">optional</span></>, '% a year')}
              <label class="field"><span>Ends on <span class="may">optional</span></span><input class="control" type="date" value={f.until} onInput={e => set({ until: (e.target as HTMLInputElement).value })} /></label></div>
            {bought}
            {p?.until && p.until <= cairoToday() && <p class="hint">It has ended. If the money is back in your account, remove this, so that it isn't counted twice.</p>}</>}

          {kind === 'other' && <>{naming('What is it?', 'For example: a watch, or land')}{inMoney('price', 'What it is worth now', unit, c => set({ currency: c }))}{paid}{bought}</>}

          {now && <Worth p={now} waiting={loading && !market} />}
        </>}
      </Fragment>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

/** Two payments are the same one when their day and amount are, and their minute where both have one. */
const samePay = (a: PaidWith, b: PaidWith) => a.date.slice(0, 10) === b.date.slice(0, 10) && Math.abs(a.amount - b.amount) < 0.01 && (a.date.length < 11 || b.date.length < 11 || a.date === b.date);
const payDay = (x: PaidWith) => dayShort(x.date.slice(0, 10), cairoToday());

/** The payments that bought it. Nobody has to say: it's for not counting them as spending. */
function BoughtWith({ label, pay, cost, id, onPick, onRemove }: { label: string; pay: PaidWith[]; cost?: number; id?: string; onPick: () => void; onRemove: (i: number) => void }) {
  const sum = pay.reduce((t, x) => t + x.amount, 0);
  return (
    <div class="field"><span>{label} <span class="may">optional</span></span>
      {pay.length > 0 && <Chosen pay={pay} id={id} onRemove={onRemove} />}
      <button type="button" class="control cat-field" onClick={onPick}><span class="t">{pay.length ? 'Add another payment' : 'Choose the payment'}</span><ChevronRight size={18} aria-hidden="true" /></button>
      <span class="hint">{!pay.length ? 'It then stops counting as spending.' : cost && sum > cost * 1.05 ? <>All <span class="num">{money(sum)}</span> of it stops counting as spending, though this cost you <span class="num">{money(cost)}</span>.</> : `${pay.length > 1 ? "They aren't" : "It isn't"} counted as spending.`}</span></div>
  );
}

/** A link keeps only the day and the amount: the names are looked up. */
function Chosen({ pay, id, onRemove }: { pay: PaidWith[]; id?: string; onRemove: (i: number) => void }) {
  const { data } = useApi<{ payments: Payment[] }>('holdings/payments');
  // of two alike, the one that's linked to this
  const name = (x: PaidWith) => { const all = (data?.payments ?? []).filter(y => samePay(x, y)); return (all.find(y => id && y.holding === id) ?? all[0])?.merchant; };
  return <ul class="name-list">{pay.map((x, i) => { const called = name(x); return (
    <li key={`${x.date}|${x.amount}|${i}`}><span><bdi class="t">{called ?? payDay(x)}</bdi>{called && <span class="sub block">{payDay(x)}</span>}</span>
      <span class="row-end"><span class="num">{money(x.amount)}</span><button type="button" class="icon-btn" aria-label={`Not bought with ${called ?? 'the payment'} of ${payDay(x)}`} onClick={() => onRemove(i)}><X size={16} /></button></span></li>); })}</ul>;
}

/** Your payments of the last two years. First the ones of about what this cost, when that's known. */
function PickPayment({ taken, id, about, onPick }: { taken: PaidWith[]; id?: string; about: number; onPick: (x: Payment) => void }) {
  const { data, error, reload } = useApi<{ payments: Payment[] }>('holdings/payments');
  const [words, setWords] = useState(''), [by, setBy] = useState<'newest' | 'largest'>('newest');
  const q = words.trim().toLowerCase(), typed = amountIn(words), left = [...taken];
  const free = (data?.payments ?? []).filter(x => { const i = left.findIndex(y => samePay(x, y)); if (i >= 0) left.splice(i, 1); return i < 0; });
  const found = free.filter(x => !q || `${x.merchant} ${x.category} ${x.group ?? ''}`.toLowerCase().includes(q) || (typed > 0 && String(x.amount).startsWith(String(typed))));
  const off = (x: Payment) => Math.abs(x.amount - about), near = q || !(about > 0) ? [] : found.filter(x => off(x) <= about * 0.02 && (!x.holding || x.holding === id)).sort((a, b) => off(a) - off(b)).slice(0, 3);
  const rest = found.filter(x => !near.includes(x)); if (by === 'largest') rest.sort((a, b) => b.amount - a.amount);
  const row = (x: Payment, i: number) => { const other = !!x.holding && x.holding !== id; return (
    <li key={`${x.date}|${x.amount}|${x.merchant}|${i}`}><button type="button" class="tx" disabled={other} onClick={() => onPick(x)}>
      <Tile category={x.category} />
      <span class="tx-main"><span class="name"><bdi class="t">{x.merchant}</bdi></span><span class="sub">{payDay(x)}{x.group && !(x.holding && !other) ? <>, {other ? 'linked to' : 'part of'} <bdi>{x.group}</bdi></> : ''}</span></span>
      <span class="num amount">{money(x.amount)}</span>
    </button></li>); };
  return <>
    <label class="search"><Search size={17} aria-hidden="true" /><input type="search" placeholder="Name or amount" aria-label="Name or amount" autoComplete="off" value={words} onInput={e => setWords((e.target as HTMLInputElement).value)} /></label>
    {error && !data && <ErrorLine error={error} retry={reload} />}
    {!data && !error && <SkeletonRows n={7} />}
    {data && !found.length && <EmptyLine>{q ? `Nothing in the last two years matches “${words.trim()}”.` : 'There are no payments yet.'}</EmptyLine>}
    {near.length > 0 && <div class="field"><span>About what you paid</span><ul class="rows pick-list">{near.map(row)}</ul></div>}
    {rest.length > 0 && <div class="field">{near.length > 0 ? <span>Or another one</span> : null}
      <Seg label="Order" value={by} options={[{ id: 'newest', name: 'Newest' }, { id: 'largest', name: 'Largest' }]} onChange={setBy} />
      <div class="pick-list"><Rows key={q} items={rest} first={25} noun="payments">{row}</Rows></div></div>}
  </>;
}

/** What it comes to, as you type. */
function Worth({ p, waiting }: { p: Position; waiting: boolean }) {
  if (!(p.shares > 0) || (p.kind === 'other' && p.price == null)) return null;
  if (p.value == null) return waiting ? <p class="worth"><span>Worth now</span><span class="sub">Looking…</span></p> : <p class="worth"><span>Worth now</span><span class="sub">No price yet</span></p>;
  const interest = p.kind === 'certificate' && p.rate ? (p.shares * p.rate) / 1200 : 0;
  return (
    <div class="worth" aria-live="polite"><span>Worth now</span>
      <span class="amount-col"><span class="num total">{money(p.value)} {cur()}</span>
        {p.pl != null ? <span class="sub">{than(p.pl)}</span> : interest > 0 && <span class="sub"><span class="num">{money(interest)}</span> {p.currency ?? cur()} a month in interest</span>}</span></div>
  );
}

/** The price of a gram: what shops pay where that's published, or else the world's. Or what you say your shop pays: then the difference is kept, and the world's price followed. */
function GramPrice({ kind, purity, world, gap, shop, loading, typed, onType, onWorld }: { kind: 'gold' | 'silver'; purity: number; world?: number; gap?: { ratio: number; at: string }; shop?: Price; loading: boolean; typed: string | null; onType: (v: string) => void; onWorld: () => void }) {
  if (!world) return loading ? null : <p class="hint">The world price isn't here yet. It will be added when it arrives.</p>;
  const what = `${purityName(kind, purity)}${kind === 'silver' ? ' silver' : ''}`, ratio = gap?.ratio ?? shop?.price ?? 1, percent = Math.round((ratio - 1) * 1000) / 10, far = `World price ${percent < 0 ? 'less' : 'plus'} ${Math.abs(percent)}%`;
  if (typed === null) return (
    <div class="field"><span>A gram of {what}</span>
      <button type="button" class="control cat-field" onClick={() => onType(gap ? money(world * gap.ratio) : '')}>
        <span class="t"><span class="num">{money(world * ratio)}</span> {cur()}</span><span class="link">Change</span></button>
      <span class="hint">{gap ? `${far}, as you typed ${gap.at === cairoToday() ? 'today' : `on ${shortDate(gap.at)}`}.` : !shop ? 'The world price. Shops usually differ by a few percent.'
        : daysSince(shop.at) < 4 ? <>What shops in {SHOP_SOURCE.where} pay for it, from <Credit />.</> : <>{far}, like shops in {SHOP_SOURCE.where} on {shortDate(shop.at)}, from <Credit />.</>}</span></div>
  );
  return (
    <div class="field"><span id="l-gram">What a shop pays you for a gram of {what}</span>
      <span class="amount-input"><input class="control num" inputMode="decimal" autoComplete="off" aria-labelledby="l-gram" value={typed} onInput={e => onType((e.target as HTMLInputElement).value)} ref={focusOnce} /><span class="unit">{cur()}</span></span>
      <span class="hint">{shop ? 'If your shop pays something else, type it once.' : 'Type it once.'} Millim keeps the difference from the world price, and follows the world price from then on.</span>
      {typed && <button type="button" class="link" onClick={onWorld}>{shop ? 'Use the market price' : 'Use the world price'}</button>}</div>
  );
}
const focusOnce = (el: HTMLInputElement | null) => { if (el && !el.dataset.seen) { el.dataset.seen = '1'; el.focus({ preventScroll: true }); } };

/** A share, by the company's name or its symbol, in any market. */
function FindShare({ held, onHeld, onPick, onType }: { held: Position[]; onHeld: (p: Position) => void; onPick: (x: Found) => void; onType: (symbol: string) => void }) {
  const [words, setWords] = useState(''), [found, setFound] = useState<{ for: string; shares: Found[]; error?: string } | null>(null);
  const timer = useRef(0), latest = useRef('');
  const look = (v: string) => {
    setWords(v); const q = latest.current = v.trim(); clearTimeout(timer.current);
    if (q.length < 2) { setFound(null); return; }
    timer.current = window.setTimeout(() => api<{ shares: Found[] }>(`prices/find?q=${encodeURIComponent(q)}`).then(r => r.shares, e => (e as Error).message)
      .then(r => { if (latest.current === q) setFound(typeof r === 'string' ? { for: q, shares: [], error: r } : { for: q, shares: r }); }), 350);
  };
  const waiting = words.trim().length >= 2 && found?.for !== words.trim(), mine = (x: Found) => held.find(h => h.kind === 'share' && h.symbol === x.symbol && (h.market ?? '') === x.market);
  return <>
    <label class="search"><Search size={17} aria-hidden="true" /><input type="search" placeholder="Company or symbol" aria-label="Company or symbol" autoComplete="off" autoCapitalize="off" spellcheck={false} value={words} onInput={e => look((e.target as HTMLInputElement).value)} /></label>
    {waiting && !found?.shares.length ? <SkeletonRows n={3} /> : found?.shares.length ? <ul class="rows" aria-busy={waiting}>{found.shares.map(x => { const have = mine(x); return (
      <li key={`${x.market}:${x.symbol}`}><button class="tx" onClick={() => (have ? onHeld(have) : onPick(x))}>
        <Avatar name={x.symbol} size={36} />
        <span class="tx-main"><span class="name">{x.name}</span><span class="sub">{x.symbol}, {MARKETS[x.market]?.[0] ?? x.market}{have ? ', in your list' : ''}</span></span>
        {x.price != null && <span class="amount-col"><span class="num">{priced(x.price)}</span><span class="sub">{x.currency}</span></span>}<ChevronRight size={16} class="chev" aria-hidden="true" />
      </button></li>); })}</ul>
      : found ? <EmptyLine>{found.error ?? 'Nothing found. Write it in English letters, or only its first word.'}</EmptyLine>
        : <p class="hint">In English letters, like Apple or COMI.</p>}
    {found && !waiting && <p class="center"><button type="button" class="link" onClick={() => onType(/^[\w.&-]{1,12}$/.test(words.trim()) ? words.trim().toUpperCase() : '')}>It isn't here: type it myself</button></p>}
  </>;
}
