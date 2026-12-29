// This month's spending as one line, day by day, against the usual month (dashed). Slide a finger along it and the
// screen's big number becomes that day's (`onDay`), so the finger never covers what you're reading.
import { useEffect, useRef, useState } from 'preact/hooks';
import { whole } from './format.ts';

export function Pace({ daily, days, month, target, name, onDay }: { daily: number[]; days: number; month: string; target: number; name: string; onDay?: (day: number | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340);
  const [at, set] = useState<number | null>(null);
  const setAt = (d: number | null) => { if (d !== at) { set(d); onDay?.(d !== null && d < daily.length ? d : null); } };
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(e => { const n = Math.round(e[0].contentRect.width); if (n) setW(n); }); ro.observe(ref.current); return () => ro.disconnect();
  }, []);
  const H = w > 520 ? 210 : 150, top = 22, base = H - 24, left = 5, right = w - 5;
  const hi = Math.max(target, ...daily, 1), lo = Math.min(0, ...daily);
  const x = (d: number) => left + ((d - 1) / (days - 1)) * (right - left), y = (v: number) => base - ((v - lo) / (hi - lo)) * (base - top);
  const trace = (list: number[]) => list.map((v, i) => `${i ? 'L' : 'M'}${x(i + 1).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const now = daily.length, line = trace(daily), day = at ?? now, value = daily[day - 1] ?? 0, px = x(day);
  const pick = (e: PointerEvent) => { const r = ref.current!.getBoundingClientRect(); setAt(Math.max(1, Math.min(now, Math.round(((e.clientX - r.left - left) / (right - left)) * (days - 1)) + 1))); };
  const label = at !== null && at !== now ? `${day} ${month}` : 'Today';
  const lx = Math.max(left + label.length * 3.4, Math.min(right - label.length * 3.4, px));
  // the usual month's name sits on its own line, where this month's line is furthest away
  const tag = `${name} month: ${whole(target)}`.replace('Budget month', 'Budget'), half = tag.length * 3.2 + 6;
  const uy = (px: number) => y((target * (((px - left) / (right - left)) * (days - 1) + 1)) / days);
  let spot = { x: 0, y: 0, room: -1 };
  for (let cx = left + half; cx <= right - half; cx += 8) for (const side of [-1, 1]) {
    const ty = uy(side < 0 ? cx + half : cx - half) + (side < 0 ? -9 : 19); // clear of the dashed line along the whole word
    if (ty < 12 || ty > base - 6) continue;
    const room = Math.min(40, ...daily.map((v, i) => (Math.abs(x(i + 1) - cx) <= half + 6 ? Math.abs(y(v) - (ty - 4)) : 99)), now > 0 && Math.abs(x(now) - cx) <= half + 4 && ty > y(daily[now - 1]) ? 0 : 99);
    if (room > spot.room + 1) spot = { x: cx, y: ty, room };
  }
  return (
    <div class="pace" ref={ref} onPointerDown={pick} onPointerMove={e => (e.pointerType === 'mouse' || e.buttons) && pick(e)} onPointerLeave={() => setAt(null)} onPointerUp={e => e.pointerType !== 'mouse' && setAt(null)} onPointerCancel={() => setAt(null)}>
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="img" aria-label={`Spending by day: ${whole(daily[now - 1] ?? 0)} by day ${now}${target > 0 ? `, ${name.toLowerCase()} ${whole(target)} for the whole month` : ''}`}>
        <line x1={left} x2={right} y1={y(0)} y2={y(0)} class="pace-base" />
        {target > 0 && <line x1={x(1)} y1={y(target / days)} x2={x(days)} y2={y(target)} class="pace-usual" />}
        {now > 1 && <path d={line} class={`pace-line${day < now ? ' faint' : ''}`} />}
        {day < now && day > 1 && <path d={trace(daily.slice(0, day))} class="pace-line" />}
        {now > 0 && <><line x1={px} x2={px} y1={y(value) + 7} y2={base} class="pace-drop" /><circle cx={px} cy={y(value)} r="5" class="pace-dot" /></>}
        <text x={lx} y={H - 6} text-anchor="middle" class="pace-text now">{label}</text>
        {lx > 80 && <text x={left} y={H - 6} class="pace-text">1 {month}</text>}
        {lx < right - 70 && <text x={right} y={H - 6} text-anchor="end" class="pace-text">{days} {month}</text>}
        {target > 0 && spot.room > 9 && <text x={spot.x} y={spot.y} text-anchor="middle" class="pace-text amount">{tag}</text>}
      </svg>
    </div>
  );
}
