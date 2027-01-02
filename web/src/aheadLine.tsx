// Your account's balance in the days ahead, as steps: the bills, what's due and your salary. Dashed: the same with your usual
// days of shopping. Slide a finger along it and the words above say that day's balance (`onDay`).
import { useEffect, useRef, useState } from 'preact/hooks';
import { daysTo, type Line } from '../../src/ledger/coming.ts';
import { shortDate, whole } from './format.ts';

/** What the account has `n` days from now: known, and with usual days. */
export const balanceOn = (l: Line, n: number) => l.steps.reduce((b, s) => (daysTo(l.from, s.day) <= n ? s.balance : b), l.start);

export function AheadLine({ line, perDay, mark, salary, onDay }: { line: Line; perDay: number; mark: number; salary?: string; onDay: (n: number | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340), [at, set] = useState<number | null>(null);
  const setAt = (n: number | null) => { if (n !== at) { set(n); onDay(n); } };
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(e => { const n = Math.round(e[0].contentRect.width); if (n) setW(n); }); ro.observe(ref.current); return () => ro.disconnect();
  }, []);
  const days = Math.max(1, daysTo(line.from, line.to)), H = w > 520 ? 210 : 170, top = 20, base = H - 24, left = 5, right = w - 5;
  const known = Array.from({ length: days + 1 }, (_, n) => balanceOn(line, n)), usual = known.map((b, n) => b - perDay * n);
  // zero is in the picture when the balance comes near it; a small change isn't drawn as a big one
  const max = Math.max(...known, 1), min = Math.min(...known, ...usual), lo = min < max * 0.35 ? Math.min(0, min) : Math.min(min, max * 0.75), hi = max;
  const x = (n: number) => left + (n / days) * (right - left), y = (v: number) => base - 6 - ((v - lo) / (hi - lo || 1)) * (base - 6 - top);
  const steps = known.reduce((d, b, n) => d + (n ? `H${x(n).toFixed(1)}${b !== known[n - 1] ? `V${y(b).toFixed(1)}` : ''}` : `M${x(0)} ${y(b).toFixed(1)}`), '');
  const dashed = usual.reduce((d, b, n) => { const jump = n ? known[n] - known[n - 1] : 0; return d + (n ? `L${x(n).toFixed(1)} ${y(b - jump).toFixed(1)}${jump ? `L${x(n).toFixed(1)} ${y(b).toFixed(1)}` : ''}` : `M${x(0)} ${y(b).toFixed(1)}`); }, '');
  const pick = (e: PointerEvent) => { const r = ref.current!.getBoundingClientRect(); setAt(Math.max(0, Math.min(days, Math.round(((e.clientX - r.left - left) / (right - left)) * days)))); };

  // the biggest steps have their name beside them, where it covers neither line
  const placed: { x: number; y: number; w: number; name: string; end: boolean }[] = [], tall = y(lo) - y(hi);
  for (const s of [...line.steps].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 4)) {
    const n = daysTo(line.from, s.day), a = y(known[n] - s.amount), b = y(known[n]), name = s.names.length > 1 ? `${s.names[0]} +${s.names.length - 1}` : s.names[0], text = name.length > 16 ? `${name.slice(0, 15).trim()}…` : name, wide = text.length * 6.6 + 4;
    if (Math.abs(a - b) < tall * 0.08) continue;
    let best: { x: number; y: number; end: boolean; room: number } | undefined;
    for (const end of s.amount > 0 ? [true, false] : [false, true]) for (const part of [0.5, 0.25, 0.75]) {
      const bx = end ? x(n) - 8 - wide : x(n) + 8, ty = a + (b - a) * part + 4; if (bx < 0 || bx + wide > w) continue;
      let room = 30;
      for (let d = 0; d <= days; d++) if (x(d) >= bx - 6 && x(d) <= bx + wide + 6 && d !== n) room = Math.min(room, Math.abs(y(known[d]) - (ty - 4)), perDay ? Math.abs(y(usual[d]) - (ty - 4)) : 99);
      if (placed.some(p => bx < p.x + p.w + 4 && p.x < bx + wide + 4 && Math.abs(p.y - ty) < 15)) continue;
      if (room > 9 && (!best || room > best.room + 4)) best = { x: bx, y: ty, end, room };
    }
    if (best) placed.push({ x: best.x, y: best.y, w: wide, name: text, end: best.end });
  }
  const shown = at ?? mark, px = x(shown), finger = at === null ? '' : at === 0 ? 'Today' : shortDate(dayOf(line, at));
  const ticks = [{ n: 0, text: 'Today', anchor: 'start' }, ...(salary && daysTo(line.from, salary) > 0 && daysTo(line.from, salary) < days ? [{ n: daysTo(line.from, salary), text: shortDate(salary), anchor: 'middle' }] : []), { n: days, text: shortDate(line.to), anchor: 'end' }] as const;
  const near = (n: number) => !!finger && Math.abs(x(n) - px) < 62, lx = Math.max(left + finger.length * 3.4, Math.min(right - finger.length * 3.4, px));
  const clear = (n: number) => n === 0 || n === days || (x(n) > left + 66 && x(n) < right - 72);
  return (
    <div class="pace" ref={ref} onPointerDown={pick} onPointerMove={e => (e.pointerType === 'mouse' || e.buttons) && pick(e)} onPointerLeave={() => setAt(null)} onPointerUp={e => e.pointerType !== 'mouse' && setAt(null)} onPointerCancel={() => setAt(null)}>
      <svg width={w} height={H} viewBox={`0 0 ${w} ${H}`} role="img" aria-label={`Your balance until ${shortDate(line.to)}: ${whole(line.start)} now. ${line.steps.map(s => `${shortDate(s.day)}, ${s.names.join(' and ')}: ${whole(s.balance)}`).join('. ')}`}>
        <line x1={left} x2={right} y1={lo < 0 ? y(0) : base} y2={lo < 0 ? y(0) : base} class="pace-base" />
        {lo < 0 && <text x={left} y={y(0) - 5} class="pace-text">0</text>}
        {perDay > 0 && <path d={dashed} class="pace-usual ahead-usual" />}
        <path d={steps} class="pace-line ahead-line" />
        {placed.map(p => <text key={p.name} x={p.end ? p.x + p.w : p.x} y={p.y} text-anchor={p.end ? 'end' : 'start'} class="pace-text">{p.name}</text>)}
        {at !== null && <line x1={px} x2={px} y1={y(known[shown]) + 7} y2={base} class="pace-drop" />}
        {at !== null && perDay > 0 && <circle cx={px} cy={y(usual[shown])} r="3.5" class="ahead-dot" />}
        <circle cx={px} cy={y(known[shown])} r="5" class="pace-dot" />
        {ticks.filter(t => clear(t.n) && !near(t.n)).map(t => <text key={t.n} x={t.n === 0 ? left : t.n === days ? right : x(t.n)} y={H - 6} text-anchor={t.anchor} class={`pace-text${t.n ? '' : ' now'}`}>{t.text}</text>)}
        {finger && <text x={lx} y={H - 6} text-anchor="middle" class="pace-text now">{finger}</text>}
      </svg>
    </div>
  );
}
/** The same line, as small as a word: what opening it will show. */
export function Glimpse({ line }: { line: Line }) {
  const days = Math.max(1, daysTo(line.from, line.to)), all = [line.start, ...line.steps.map(s => s.balance)], lo = Math.min(...all), hi = Math.max(...all), y = (v: number) => (hi > lo ? 21 - ((v - lo) / (hi - lo)) * 18 : 12).toFixed(1);
  return <svg class="glimpse" width="56" height="24" viewBox="0 0 56 24" aria-hidden="true"><path d={`M1 ${y(line.start)}${line.steps.map(s => `H${(1 + (daysTo(line.from, s.day) / days) * 54).toFixed(1)}V${y(s.balance)}`).join('')}H55`} /></svg>;
}
/** The date `n` days into it. */
export const dayOf = (l: Line, n: number) => new Date(Date.parse(l.from) + n * 864e5).toISOString().slice(0, 10);
