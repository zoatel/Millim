// The phone's navigation: one button by the thumb. It says where you are, and opens every screen in one list.
// Tap it and tap a screen, or hold it, slide to a screen and let go.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { jump } from './nav.ts';
import { ScreenMark, type Numbers } from './marks.tsx';
import { cover, still } from './ui.tsx';
import { useUpdate } from './update.tsx';

interface Screen { path: string; name: string }
const HOLD = 200;   // ms: a finger that moves sooner is scrolling the page, which often starts right here
const count = (n: number) => (n > 99 ? '99+' : n);
const New = () => (useUpdate()?.fresh.length ? <span class="nav-new"><span class="sr-only">, </span>New<span class="sr-only"> version ready</span></span> : null);

export function NavButton({ screens, active, path, compact, ...numbers }: { screens: Screen[]; active: Screen; path: string; compact: boolean } & Numbers) {
  const [open, setOpen] = useState(false), [under, setUnder] = useState<string | null>(null); // the row under a sliding finger
  const nav = useRef<HTMLElement>(null), button = useRef<HTMLButtonElement>(null), leaving = useRef(false);
  const waiting = numbers.review ?? 0, opened = useRef(false); if (open) opened.current = true; // a newer version is looked for once, when the list is first opened

  const choose = (to: string) => {
    leaving.current = true; setOpen(false);
    if (to !== path) jump(to); else requestAnimationFrame(() => scrollTo({ top: 0, behavior: still() ? 'auto' : 'smooth' }));
  };
  const now = useRef({ open, choose }); now.current = { open, choose };
  useEffect(() => setOpen(false), [path]); // going back with a swipe closes it too

  useLayoutEffect(() => {
    if (!open) return;
    const uncover = cover(nav.current!), phone = matchMedia('(max-width: 760px)');
    const close = () => setOpen(false), key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.body.classList.add('sheet-open'); leaving.current = false;
    nav.current!.querySelector<HTMLElement>('[aria-current]')?.focus({ preventScroll: true });
    document.addEventListener('keydown', key); phone.addEventListener('change', close); // turned on its side there may be a sidebar instead
    return () => {
      uncover(); document.body.classList.remove('sheet-open');
      document.removeEventListener('keydown', key); phone.removeEventListener('change', close);
      if (leaving.current) (document.activeElement as HTMLElement | null)?.blur(); else button.current?.focus({ preventScroll: true });
    };
  }, [open]);

  // hold, slide, let go
  useEffect(() => {
    const el = button.current!;
    let timer = 0, sliding = false, x = 0, y = 0;
    const at = (t: Touch) => document.elementFromPoint(t.clientX, t.clientY), row = (t: Touch) => at(t)?.closest<HTMLElement>('.nav-list a')?.dataset.to ?? null;
    const end = () => { clearTimeout(timer); timer = 0; sliding = false; setUnder(null); };
    const down = (e: TouchEvent) => {
      end(); if (e.touches.length > 1 || now.current.open) return;
      x = e.touches[0].clientX; y = e.touches[0].clientY;
      timer = window.setTimeout(() => { timer = 0; sliding = true; setOpen(true); }, HOLD);
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (sliding) { e.preventDefault(); e.stopPropagation(); setUnder(row(t)); } // neither a scroll nor a pull to refresh
      else if (timer && Math.hypot(t.clientX - x, t.clientY - y) > 8) end();
    };
    const up = (e: TouchEvent) => {
      if (!sliding) return end();
      const t = e.changedTouches[0], to = row(t);
      e.preventDefault(); end();                   // no click after it
      if (to) now.current.choose(to); else if (!el.contains(at(t))) setOpen(false); // let go on the button: the list stays, to be tapped
    };
    el.addEventListener('touchstart', down, { passive: true }); el.addEventListener('touchmove', move, { passive: false }); el.addEventListener('touchend', up); el.addEventListener('touchcancel', end);
    return () => { end(); el.removeEventListener('touchstart', down); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', up); el.removeEventListener('touchcancel', end); };
  }, []);

  return (
    <nav class={`nav-one${open ? ' open' : compact ? ' compact' : ''}`} aria-label="Main" ref={nav}>
      <div class="nav-dim" onClick={() => setOpen(false)} />
      <button class="nav-button" ref={button} aria-expanded={open} aria-controls="nav-list" aria-label={`${active.name}. All screens${waiting ? `, ${waiting} to review` : ''}`} onClick={() => setOpen(!open)}>
        <ScreenMark screen={active.path} on {...numbers} />
        <span class="nav-name"><span key={active.path}>{active.name}</span></span>
        {!!waiting && active.path !== '/review' && <span class="nav-badge">{count(waiting)}</span>}
      </button>
      <div class="nav-list" id="nav-list" inert={!open}>
        {screens.map(n => (
          <a key={n.path} href={`#${n.path}`} data-to={n.path} class={`${n === active ? 'on' : ''}${n.path === under ? ' under' : ''}`} aria-current={n === active ? 'page' : undefined}
            onClick={e => { e.preventDefault(); choose(n.path); }}>
            <ScreenMark screen={n.path} on={n === active} {...numbers} /><span class="t">{n.name}</span>
            {n.path === '/review' && !!waiting && <span class="nav-badge"><span class="sr-only">, </span>{count(waiting)}<span class="sr-only"> waiting</span></span>}
            {n.path === '/settings' && opened.current && <New />}
          </a>
        ))}
      </div>
    </nav>
  );
}
