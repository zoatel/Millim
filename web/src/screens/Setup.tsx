// First-time setup: a new Millim, before any card digits are known. It starts from your bank
// statements: they become your history, and they already say most of what the setup needs. Nothing is saved on the server
// until the history is in (the accounts go last), so closing the page halfway just brings you back to the step you were at.
import type { ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Lock } from 'lucide-preact';
import { api, checkToken, setToken, type People, type PlaceList } from '../api.ts';
import { NamePlaces, toName } from '../namePlaces.tsx';
import { Meet, strangers } from '../meet.tsx';
import { choiceId, firstPick, partsOf, SalaryDays, SalaryField, salaryBody, type SalaryPick } from '../salary.tsx';
import { cairoToday, cur, money, monthName, whole } from '../format.ts';
import { config, useConfig, type Account, type AppConfig } from '../../../src/config.ts';
import { combineStatements, listOf, nextMonth, type Found } from '../../../src/statements/read.ts';
import { monthSpan, planClose, readFiles, saveClose, StatementPicker, type CloseInputs, type Picked } from '../statementFiles.tsx';
import { ChooseCopy, CopyFacts, useRestore } from '../copy.tsx';
import { cardLacks, ConnectPhone, closesOn, DaySelect, DigitChips, NumField } from '../setupParts.tsx';
import { cycleFrom } from '../accounts.ts';

let moved = false; // the first page opens as it is; every one after it is read out from its title
function Frame({ step, of = 4, title, sub, children }: { step?: number; of?: number; title: string; sub: string; children: ComponentChildren }) {
  const h = useRef<HTMLHeadingElement>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (moved && !box.current!.contains(document.activeElement)) h.current!.focus({ preventScroll: true }); moved = true; }, [step, title]);
  // return on the keyboard goes on, like tapping the button
  const enter = (e: KeyboardEvent) => {
    const t = e.target as HTMLInputElement;
    if (e.key !== 'Enter' || e.defaultPrevented || t.tagName !== 'INPUT' || t.type === 'checkbox' || t.form || t.closest('.name-places')) return;
    e.preventDefault(); box.current!.querySelector<HTMLButtonElement>('.setup-box > .row-actions .btn.primary:not(:disabled)')?.click();
  };
  return (
    <main class="signin"><div class="signin-box setup-box" key={step} ref={box} onKeyDown={enter}>
      <div class="brand"><b>Millim</b>{step && <span class="scope">Step {step} of {of}</span>}</div>
      {step && <div class="progress" aria-hidden="true">{Array.from({ length: of }, (_, i) => i + 1).map(i => <i key={i} class={i <= step ? 'on' : ''} />)}</div>}
      <h1 ref={h} tabIndex={-1}>{title}</h1><p class="subline">{sub}</p>{children}
    </div></main>
  );
}

/** Signing in: with the password chosen when Millim was deployed, or with a token (installs set up by hand). */
export function SignIn({ ways, note }: { ways: { password: boolean; token: boolean }; note?: string }) {
  const [byToken, setByToken] = useState(!ways.password);
  const [value, setValue] = useState('');
  const [err, setErr] = useState<string | null>(note ?? null);
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (matchMedia('(pointer: fine)').matches) field.current?.focus(); }, [byToken]);
  const submit = async (raw: string) => {
    if (busy) return;
    setErr(null);
    if (byToken) {
      const token = raw.replace(/^Bearer\s+/i, '').trim();
      if (!token) return;
      setBusy(true);
      const ok = await checkToken(token).catch(() => null);
      if (ok) { setToken(token); location.reload(); return; }
      setErr(ok === null ? "Couldn't reach your Millim. Check your connection." : "This token isn't right. Copy it again, all of it."); setBusy(false); return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: raw }), signal: AbortSignal.timeout(25_000) });
      const j = await res.json().catch(() => ({})) as { token?: string; error?: string };
      if (j.token) { setToken(j.token); location.reload(); return; }
      setErr(j.error ?? 'Something went wrong. Try again in a minute.'); setWrong(res.status === 403);
    } catch { setErr("Couldn't reach your Millim. Check your connection."); }
    setBusy(false);
  };
  const paste = async () => { try { const t = await navigator.clipboard.readText(); setValue(t); submit(t); } catch { setErr("Couldn't read the clipboard. Paste the token in the field."); } };
  if (!ways.password && !ways.token)
    return <Frame title="Almost there" sub="This Millim has no password yet, so nobody can sign in. In Cloudflare, open your Millim's Settings, then Variables and Secrets. Add a secret called SETUP_PASSWORD with at least 10 characters, then reload this page."><div class="row-actions"><button class="btn primary" onClick={() => location.reload()}>Reload</button></div></Frame>;
  return (
    <Frame title={byToken ? 'Sign in' : 'Welcome to Millim'} sub={byToken ? 'Paste your token. It stays on this device only.' : 'Enter the password you chose when you made your Millim.'}>
      <form onSubmit={e => { e.preventDefault(); submit(value); }}>
        <label class="field"><span>{byToken ? 'Token' : 'Password'}</span>
          {byToken
            ? <input ref={field} class="control" value={value} autoComplete="off" autoCapitalize="off" spellcheck={false} onInput={e => setValue((e.target as HTMLInputElement).value)} />
            : <input ref={field} class="control" type="password" value={value} autoComplete="current-password" onInput={e => setValue((e.target as HTMLInputElement).value)} />}</label>
        {err && <p class="error-line" role="alert">{err}</p>}
        {wrong && !byToken && <p class="hint">Forgot it? In Cloudflare, open your Millim's Settings, then Variables and Secrets, and give SETUP_PASSWORD a new value.</p>}
        <div class="row-actions">
          {byToken && <button type="button" class="btn" onClick={paste} disabled={busy}>Use copied token</button>}
          <button class="btn primary" disabled={busy || !value.trim()}>{busy ? 'Checking…' : 'Sign in'}</button>
        </div>
        {ways.password && ways.token && <button type="button" class="link sm" onClick={() => { setByToken(!byToken); setValue(''); setErr(null); }}>{byToken ? 'Use the password instead' : 'I have a token'}</button>}
      </form>
    </Frame>
  );
}

// Choosing the files and filling this in is work, and step 3 sends people to their bank's app: an iPhone can close Millim
// meanwhile. So it stays on this device until the setup is done, or for a day.
const DRAFT = 'millim.setup', FILES = 'millim.setup.files';
interface Draft { at: number; step: number; files: number; debit: Account; card: Account; withCard: boolean; salary?: SalaryPick; balance?: number; owed?: number; settled: boolean; filled: string }
const keep = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { localStorage.removeItem(k); } }; // too big to keep: they're chosen again
export const forgetDraft = () => { localStorage.removeItem(DRAFT); localStorage.removeItem(FILES); };
function lastDraft(): { files: Picked[]; draft: Partial<Draft> } {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT) ?? 'null') as Draft | null, files = (JSON.parse(localStorage.getItem(FILES) ?? '[]') as Picked[]).map((p, i) => ({ ...p, id: -1 - i }));
    if (d && Date.now() - d.at < 864e5) return { files, draft: { ...d, step: files.length < d.files ? 1 : d.step } };
  } catch { /* not readable: start again */ }
  forgetDraft(); return { files: [], draft: {} };
}

export function Setup({ onDone }: { onDone: () => void }) {
  const [was] = useState(lastDraft), c = config();
  const [step, setStep] = useState(was.draft.step ?? 1);
  const [picked, setPicked] = useState<Picked[]>(was.files);
  const [debit, setDebit] = useState<Account>(was.draft.debit ?? { ...c.accounts.find(a => a.kind === 'current')! });
  const [card, setCard] = useState<Account>(was.draft.card ?? { ...c.accounts.find(a => a.kind === 'credit')! });
  const [withCard, setWithCard] = useState(was.draft.withCard ?? false);
  const [typing, setTyping] = useState({ debit: false, card: false });
  const [salary, setSalary] = useState<SalaryPick>(was.draft.salary ?? {});
  const [balance, setBalance] = useState(was.draft.balance ?? undefined);
  const [owed, setOwed] = useState(was.draft.owed ?? undefined);
  const [settled, setSettled] = useState(was.draft.settled ?? false);
  const [filled, setFilled] = useState(was.draft.filled ?? '');   // what was filled in from the statements: only done again when they say something else
  const [added, setAdded] = useState<{ count: number; months: string[] } | null>(null);
  const [names, setNames] = useState<'places' | 'people'>('places'), [meet, setMeet] = useState(false);   // step 4 is the places, then the people
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(null); try { await f(); } catch (x) { setErr(String((x as Error).message)); } setBusy(false); };
  const to = (n: number) => { setErr(null); setTried(false); setTyping({ debit: false, card: false }); setStep(n); scrollTo(0, 0); };

  // ---- or a copy of another Millim: everything is in it, so only the iPhone is left ----
  const [restored, setRestored] = useState(false);
  const copy = useRestore(async info => {
    forgetDraft();
    const next = await api<AppConfig>('config').catch(() => null);
    if (!next) { location.reload(); return; }
    localStorage.setItem('millim.config', JSON.stringify(next)); localStorage.setItem('millim.start', info.lastMessage || '1'); useConfig(next);
    setRestored(true); to(5);
  });

  // ---- what the statements hold ----
  const reading = picked.some(p => p.state === 'reading'), locked = picked.filter(p => p.state === 'locked').length;
  const all = useMemo(() => combineStatements(readFiles(picked)), [picked]);
  const accountMonths = Object.keys(all.debit).sort(), cardMonths = all.credit.map(s => s.month);
  const lines = Object.values(all.debit).reduce((t, l) => t + l.length, 0) + all.credit.reduce((t, s) => t + s.txns.length, 0);
  const has = accountMonths.length + cardMonths.length > 0;
  const last = all.credit.at(-1);
  // the ones that can be out by now: last month's for the account, and this month's for the card once it has closed
  const today = cairoToday(), lastMonth = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 2, 1)).toISOString().slice(0, 7);
  const cardOut = all.found.closesOn && +today.slice(8) > all.found.closesOn.day + 3 ? today.slice(0, 7) : lastMonth;
  const word = (m: string) => (m.slice(0, 4) === today.slice(0, 4) ? monthName(m).split(' ')[0] : monthName(m));
  const newer = ([[accountMonths, 'account', lastMonth], [cardMonths, 'credit card', cardOut]] as const).flatMap(([have, what, until]) => {
    const out: string[] = []; if (have.length) for (let m = nextMonth(have.at(-1)!); m <= until; m = nextMonth(m)) out.push(m);
    return out.length ? [`Your ${what} statements stop at ${word(have.at(-1)!)}. ${out.length === 1 ? `If ${word(out[0])}'s is out, add it too.` : `Add ${out.length === 2 ? listOf(out.map(word)) : `${word(out[0])} to ${word(out.at(-1)!)}`} too.`}`] : [];
  });
  const gaps = [...(locked && has ? [`${locked === 1 ? 'One file still needs its' : `${locked} files still need their`} password, so ${locked === 1 ? "it isn't" : "they aren't"} counted.`] : []), ...newer, ...all.notes];

  useEffect(() => { if (step < 4) keep(DRAFT, { at: Date.now(), step, files: picked.filter(p => p.state === 'done').length, debit, card, withCard, salary, balance, owed, settled, filled } satisfies Draft); }, [step, picked, debit, card, withCard, salary, balance, owed, settled, filled]);
  useEffect(() => { if (step < 4 && !reading) keep(FILES, picked.filter(p => p.state === 'done').map(({ file, ...p }) => p)); }, [picked, reading]);

  const useFound = () => {
    const f = all.found, now = JSON.stringify(f), before = filled ? JSON.parse(filled) as Found : undefined;
    if (now !== filled) {
      // what you typed yourself stays, beside what the statements say
      const own = (a: Account, found?: string[]) => a.numbers.filter(n => !found?.includes(n));
      if (f.accountNumbers.length) setDebit({ ...debit, numbers: [...new Set([...f.accountNumbers, ...own(debit, before?.accountNumbers)])] });
      if (f.cardNumbers.length) {
        setWithCard(true);
        setCard({ ...card, numbers: [...new Set([...f.cardNumbers, ...own(card, before?.cardNumbers)])], creditLimit: f.creditLimit ?? card.creditLimit, dueDay: f.dueDay ?? card.dueDay, cycleStartDay: f.closesOn ? cycleFrom(f.closesOn.day) : card.cycleStartDay });
      }
      if (!f.pay.some(p => choiceId(p) === salary.which)) setSalary(salary.which === 'other' ? salary : firstPick(f.pay));   // an answer you gave stays
      // paid already, if the account's statements show it after the card's statement came out
      if (last) setSettled(Object.values(all.debit).flat().filter(t => t.kind === 'card_payment' && t.date.slice(0, 7) >= last.month && t.date >= (last.txns.map(t => t.posted).sort().at(-1) ?? '')).reduce((t, x) => t - x.amount, 0) >= last.amountDue - 1);
      setFilled(now);
    }
    to(2);
  };

  // what step 2 still needs, said when Continue is pressed
  const clash = withCard ? debit.numbers.find(n => card.numbers.includes(n)) : undefined;
  const lacks = clash ? `••${clash} is on both accounts. Remove it from one.`
    : typing.debit || (withCard && typing.card) ? 'Type all 4 digits.'
    : !debit.numbers.length && !withCard ? 'Add the last 4 digits of your debit card or account number.'
    : withCard ? cardLacks(card) : '';

  const finish = () => run(async () => {
    const accounts = [debit, withCard ? card : { ...card, numbers: [] }];
    const pay = debit.numbers.length ? salaryBody(salary, all.found.pay) : undefined; if (pay) await api('settings', { body: pay });
    const history = { debit: all.debit, credit: withCard ? all.credit : [] }, months = [...accountMonths, ...history.credit.map(s => s.month)];
    if (months.length) {
      const before = config(), inputs = await api<CloseInputs>('close/inputs');
      const work = (now: CloseInputs) => {
        const plan = planClose(now, history);
        if (plan.result.state.lastStatement && settled) plan.result.state.lastStatement.settled = true;
        return plan;
      };
      try {
        useConfig({ ...before, accounts });                    // the months are worked out with the accounts you just checked
        await saveClose(work(inputs), work);
      } finally { useConfig(before); }
      setAdded({ count: withCard ? lines : lines - all.credit.reduce((t, s) => t + s.txns.length, 0), months });
    }
    if (balance !== undefined && debit.numbers.length) await api('anchor', { body: { account: debit.id, value: balance } });
    if (owed !== undefined && withCard) await api('anchor', { body: { account: card.id, value: owed } });
    // last: from here on, this Millim counts as set up
    const next = await api<AppConfig>('config', { body: { accounts } });
    localStorage.setItem('millim.config', JSON.stringify(next)); localStorage.setItem('millim.start', '1'); useConfig(next);
    forgetDraft();
    // with a history, the places and the people in it that Millim doesn't know come next
    const [places, people] = months.length ? await Promise.all([api<PlaceList>('places').catch(() => undefined), api<People>('people').catch(() => undefined)]) : [];
    const todo = toName(places), some = strangers(people), sort = todo.fresh + todo.places + todo.same > 0, meet = some.guesses.length + some.ask.length > 0;
    setNames(sort ? 'places' : 'people'); setMeet(meet); to(sort || meet ? 4 : 5);
  });
  const back = (n: number) => <button type="button" class="btn" disabled={busy} onClick={() => to(n)}>Back</button>;

  const of = has || picked.length ? 5 : 4;

  if (step === 1 && (copy.info || copy.err)) return (
    <Frame title="Restore your copy" sub={copy.info ? 'Everything in it comes back: your history, places, people and settings.' : 'Nothing was changed.'}>
      {copy.info && <CopyFacts info={copy.info} />}
      {copy.err && <p class="error-line" role="alert">{copy.err}</p>}
      {copy.share !== null ? <span class="bar" role="progressbar" aria-label="Restoring" aria-valuenow={Math.round(copy.share * 100)}><i style={{ width: `${copy.share * 100}%` }} /></span> : <ChooseCopy words="Choose another file" onChange={copy.choose} />}
      <div class="row-actions"><button class="btn" disabled={copy.share !== null} onClick={copy.clear}>Back</button>{copy.info && <button class="btn primary" disabled={copy.share !== null} onClick={copy.restore}>{copy.share !== null ? 'Restoring…' : 'Restore'}</button>}</div>
    </Frame>
  );
  if (step === 1) return (
    <Frame step={1} of={of} title="Start with your statements" sub={has || picked.length ? 'They become your history.' : `Choose the PDFs from ${c.bank} Online Banking, for your account and your credit card. A year is a good start.`}>
      <StatementPicker picked={picked} onChange={setPicked} />
      {has && !reading && <div class="found">
        <p><b class="num">{whole(lines)}</b> transactions, all matching the bank's own totals.</p>
        <ul>
          {accountMonths.length > 0 && <li>Account: {monthSpan(accountMonths)}</li>}
          {cardMonths.length > 0 && <li>Credit card: {monthSpan(cardMonths)}</li>}
        </ul>
      </div>}
      {!reading && gaps.length > 0 && <div class="gaps"><ul>{gaps.map(n => <li key={n}>{n}</li>)}</ul>{has && <p>You can also add statements later.</p>}</div>}
      {picked.length > 0
        ? <>{!has && !reading && !locked && <button type="button" class="link sm" onClick={() => to(2)}>Continue without statements</button>}
          <div class="row-actions"><button class="btn primary" disabled={!has || reading} onClick={useFound}>{reading ? 'Reading…' : 'Continue'}</button></div></>
        : <><button type="button" class="link sm" onClick={() => to(2)}>I don't have any statements</button>
          <ChooseCopy words="Restore a copy of my Millim" link onChange={copy.choose} />
          <p class="stays"><Lock size={14} aria-hidden="true" />The PDFs stay on this device.</p></>}
    </Frame>
  );
  if (step === 2) return (
    <Frame step={2} of={of} title={has ? 'Check your accounts' : 'Your accounts'} sub={has ? 'Filled in from your statements. Change anything that isn\'t right.' : `Millim knows which account a ${c.bank} message is about by the last 4 digits in it.`}>
      <div class="field"><span>Current account</span>
        <DigitChips label="Current account digits" value={debit.numbers} onChange={numbers => setDebit({ ...debit, numbers })} onPending={t => setTyping(x => ({ ...x, debit: t }))} />
        <span class="hint">The last 4 digits of your debit card and of your account number. They're usually different.</span></div>
      <label class="set-row static boxed"><span class="set-label">I have a {c.bank} credit card</span>
        <input type="checkbox" role="switch" checked={withCard} onChange={e => setWithCard((e.target as HTMLInputElement).checked)} /></label>
      {withCard && <>
        <div class="field"><span>Credit card</span>
          <DigitChips label="Credit card digits" value={card.numbers} onChange={numbers => setCard({ ...card, numbers })} onPending={t => setTyping(x => ({ ...x, card: t }))} /></div>
        <NumField label="Credit limit" value={card.creditLimit} onChange={creditLimit => setCard({ ...card, creditLimit })} />
        <div class="field-row">
          <DaySelect label="Statement closes on" value={closesOn(card.cycleStartDay)} onChange={d => setCard({ ...card, cycleStartDay: cycleFrom(d) })} />
          <DaySelect label="Payment due on" value={card.dueDay} onChange={d => setCard({ ...card, dueDay: d })} />
        </div>
        <span class="hint">{!cardMonths.length ? 'Both days are on your card statement.' : all.found.closesOn?.sure ? 'The closing day is worked out from the dates on your statements.' : 'Your statements don\'t show the exact closing day, so check that one.'}</span>
        {!cardMonths.length && has && <p class="note">You haven't added a statement for this card. Your usual month waits for one, because half your spending would be missing.</p>}
      </>}
      {lacks && (tried || clash) && <p class="error-line" role="alert">{lacks}</p>}
      <div class="row-actions">{back(1)}<button class="btn primary" onClick={() => (lacks ? setTried(true) : to(3))}>Continue</button></div>
    </Frame>
  );
  if (step === 3) return (
    <Frame step={3} of={of} title="Where you stand today" sub={has ? 'Your statements stop before today, so these come from you. All optional.' : 'All optional. You can add or change these later in Settings.'}>
      {debit.numbers.length > 0 && <NumField label="Balance now" value={balance} onChange={setBalance} minus hint={`As the ${c.bank} app shows it. Messages count from here.`} />}
      {withCard && <NumField label="Owed on the credit card now" value={owed} onChange={setOwed} minus hint="The total, not only the last statement." />}
      {withCard && last && last.amountDue > 0 && <label class="set-row static boxed"><span class="set-label">{monthName(last.month).split(' ')[0]}'s card statement is paid<span class="sub num">{money(last.amountDue)} {cur()}</span></span>
        <input type="checkbox" role="switch" checked={settled} onChange={e => setSettled((e.target as HTMLInputElement).checked)} /></label>}
      {debit.numbers.length > 0 && <><SalaryField choices={all.found.pay} value={salary} onChange={p => setSalary({ ...p, days: salary.days })} /><SalaryDays parts={partsOf(salary, all.found.pay)} value={salary.days} onChange={days => setSalary({ ...salary, days })} /></>}
      {err && <p class="error-line" role="alert">{err}</p>}
      <div class="row-actions">{back(2)}<button class="btn primary" disabled={busy || [balance, owed, salary.which === 'other' ? salary.amount : 0].some(Number.isNaN)} onClick={finish}>{busy ? (has ? 'Building your history…' : 'Saving…') : 'Continue'}</button></div>
    </Frame>
  );
  if (step === 4 && names === 'people') return (
    <Frame step={4} of={of} title="Your people" sub="Who sent you money decides how it counts.">
      <Meet done="Continue" onDone={() => to(5)} />
    </Frame>
  );
  if (step === 4) return (
    <Frame step={4} of={of} title="Your places" sub={config().sorting.ai ? 'The AI in your own Cloudflare account sorts them. It only gets their names.' : 'What each shop you paid is.'}>
      <NamePlaces done="Continue" onDone={() => { if (!meet) { to(5); return; } setNames('people'); scrollTo(0, 0); }} />
    </Frame>
  );
  return (
    <Frame step={restored ? undefined : of} of={of} title="Connect your iPhone" sub={restored ? 'Your copy is restored. Connect your iPhone to this Millim, so new messages arrive here.' : added ? `Your history is in: ${whole(added.count)} transactions, ${monthSpan(added.months)}. From now on, bank messages keep it going.` : 'So that new payments arrive by themselves.'}>
      <ConnectPhone watch />
      <p class="hint">Not now? You'll find these steps in Settings, under iPhone shortcut.</p>
      <div class="row-actions"><button class="btn primary" onClick={onDone}>Open Millim</button></div>
    </Frame>
  );
}
