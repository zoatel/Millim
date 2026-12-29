// One bar per month against a dashed usual month. Press or hover a bar to read it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { whole, wholeSigned } from './format.ts';

/** Round steps (1, 2, 2.5 or 5 × a power of ten) that reach just above the highest value in 3 to 5 lines. */
export function ticks(max: number): number[] {
  const pow = 10 ** Math.floor(Math.log10(Math.max(max, 1)));
  for (const m of [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5]) { const step = m * pow, n = Math.ceil(max / step); if (n <= 5) return Array.from({ length: Math.max(n, 1) + 1 }, (_, i) => i * step); }
  return [0, max];
}

export function Bars({ labels, titles, values, now, usual }: { labels: string[]; /** the months in full, for reading one */ titles: string[]; values: number[]; /** the month still going on, in the accent colour */ now?: number; usual?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(e => { const now = Math.round(e[0].contentRect.width); if (now) setW(now); }); ro.observe(ref.current); return () => ro.disconnect();
  }, []);
  const H = 200, top = 18, base = H - 24, lines = ticks(Math.max(...values, usual ?? 0, 1)), hi = lines.at(-1)!;
  const left = whole(hi).length * 7 + 10, slot = (w - left) / Math.max(values.length, 1), bar = Math.min(36, slot * 0.64);
  const y = (v: number) => base - (Math.max(0, v) / hi) * (base - top), x = (i: number) => left + slot * (i + 0.5);
  const every = labels.includes('') ? 1 : Math.ceil(34 / slot); // month names, as many as fit; over years, only the years
  const pick = (e: PointerEvent) => { const i = Math.floor((e.clientX - ref.current!.getBoundingClientRect().left - left) / slot); setAt(i >= 0 && i < values.length ? i : null); };
  const tag = at === null ? '' : `${titles[at]}: ${wholeSigned(values[at])}`, half = tag.length * 3.6;
  return (
    <div class="chart bars" ref={ref} onPointerDown={pick} onPointerMove={e => (e.pointerType === 'mouse' || e.buttons) && pick(e)} onPointerLeave={() => setAt(null)} onPointerUp={e => e.pointerType !== 'mouse' && setAt(null)} onPointerCancel={() => setAt(null)}>
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="img" aria-label={`Spending by month: ${titles.map((l, i) => `${l} ${wholeSigned(values[i])}`).join(', ')}${usual ? `. Usual month ${whole(usual)}` : ''}`}>
        {lines.map(v => <g key={v}><line x1={left} x2={w} y1={y(v)} y2={y(v)} class={v ? 'bars-grid' : 'pace-base'} /><text x={left - 8} y={y(v) + 4} text-anchor="end" class="pace-text">{v ? whole(v) : 0}</text></g>)}
        {values.map((v, i) => <rect key={i} x={x(i) - bar / 2} width={bar} y={y(v)} height={Math.max(0, base - y(v))} rx={Math.min(3, bar / 4)} class={`bars-bar${i === now || i === at ? ' on' : ''}`} />)}
        {!!usual && <line x1={left} x2={w} y1={y(usual)} y2={y(usual)} class="bars-usual" />}
        {labels.map((l, i) => (!l || (values.length - 1 - i) % every ? null : <text key={i} x={Math.min(x(i), w - 13)} y={H - 6} text-anchor="middle" class="pace-text">{l}</text>))}
        {at !== null && <text x={Math.max(left + half, Math.min(w - half, x(at)))} y={Math.max(11, y(values[at]) - 6)} text-anchor="middle" class="pace-text now bars-tag">{tag}</text>}
      </svg>
    </div>
  );
}
