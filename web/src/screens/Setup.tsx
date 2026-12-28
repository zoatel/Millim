// First-time setup: a new Millim, before any card digits are known. It starts from your bank
// statements: they become your history, and they already say most of what the setup needs. Nothing is saved until the
// history is in (the accounts go last), so closing the page halfway just brings you back here.
import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { Lock } from 'lucide-preact';
import { api, checkToken, setToken, type PlaceList } from '../api.ts';
import { NamePlaces, toName } from '../namePlaces.tsx';
import { cairoToday, cur, money, monthName, whole } from '../format.ts';
import { config, useConfig, type Account, type AppConfig } from '../../../src/config.ts';
import { combineStatements } from '../../../src/statements/read.ts';
import { monthSpan, planClose, readFiles, saveClose, StatementPicker, type CloseInputs, type Picked } from '../statementFiles.tsx';
import { ChooseCopy, CopyFacts, useRestore } from '../copy.tsx';
import { ConnectPhone, cycleFrom, closesOn, DaySelect, DigitChips } from '../setupParts.tsx';

const num = (s: string) => Number(s.replace(/[^\d.]/g, ''));
const Frame = ({ step, of = 4, title, sub, children }: { step?: number; of?: number; title: string; sub: string; children: ComponentChildren }) => (
  <main class="signin"><div class="signin-box setup-box" key={step}>
    <div class="brand"><b>Millim</b>{step && <span class="scope">Step {step} of {of}</span>}</div>
    {step && <div class="progress" aria-hidden="true">{Array.from({ length: of }, (_, i) => i + 1).map(i => <i key={i} class={i <= step ? 'on' : ''} />)}</div>}
    <h1>{title}</h1><p class="subline">{sub}</p>{children}
  </div></main>
);

/** Signing in: with the password chosen when Millim was deployed, or with a token (installs set up by hand). */
export function SignIn({ ways, note }: { ways: { password: boolean; token: boolean }; note?: string }) {
  const [byToken, setByToken] = useState(!ways.password);
  const [value, setValue] = useState('');
  const [err, setErr] = useState<string | null>(note ?? null);
  const [busy, setBusy] = useState(false);
  const submit = async (raw: string) => {
    setErr(null);
    if (byToken) {
      const token = raw.replace(/^Bearer\s+/i, '').trim();
      if (!token) return;
      setBusy(true);
      if (await checkToken(token).catch(() => false)) { setToken(token); location.reload(); return; }
      setErr('The server refused this token.'); setBusy(false); return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/setup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: raw }) });
      const j = await res.json().catch(() => ({})) as { token?: string; error?: string };
      if (j.token) { setToken(j.token); location.reload(); return; }
      setErr(j.error ?? `The server answered ${res.status}.`);
    } catch { setErr("Couldn't reach the server. Check your connection."); }
    setBusy(false);
  };
  const paste = async () => { try { const t = await navigator.clipboard.readText(); setValue(t); submit(t); } catch { setErr("Couldn't read the clipboard. Paste the token in the field."); } };
  if (!ways.password && !ways.token)
    return <Frame title="Almost there" sub="This Millim has no password yet, so nobody can sign in. In Cloudflare, open your Worker's Settings, then Variables and Secrets. Add a secret called SETUP_PASSWORD with at least 10 characters, then reload this page."><div class="row-actions"><button class="btn primary" onClick={() => location.reload()}>Reload</button></div></Frame>;
  return (
    <Frame title={byToken ? 'Sign in' : 'Welcome to Millim'} sub={byToken ? 'Paste your API token. It stays on this device only.' : 'Enter the password you chose when you deployed Millim.'}>
      <form onSubmit={e => { e.preventDefault(); submit(value); }}>
        <label class="field"><span>{byToken ? 'Token' : 'Password'}</span>
          {byToken
            ? <input class="control" value={value} autoComplete="off" autoCapitalize="off" spellcheck={false} onInput={e => setValue((e.target as HTMLInputElement).value)} />
            : <input class="control" type="password" value={value} autoComplete="current-password" onInput={e => setValue((e.target as HTMLInputElement).value)} />}</label>
        {err && <p class="error-line">{err}</p>}
        <div class="row-actions">
          {byToken && <button type="button" class="btn" onClick={paste} disabled={busy}>Use copied token</button>}
          <button class="btn primary" disabled={busy || !value.trim()}>{busy ? 'Checking…' : 'Sign in'}</button>
        </div>
        {ways.password && <button type="button" class="link sm" onClick={() => { setByToken(!byToken); setValue(''); setErr(null); }}>{byToken ? 'Use the password instead' : 'I have a token'}</button>}
      </form>
    </Frame>
  );
}

export function Setup({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(1);
  const c = config();
  const [picked, setPicked] = useState<Picked[]>([]);
  const [debit, setDebit] = useState<Account>({ ...c.accounts.find(a => a.kind === 'current')! });
  const [card, setCard] = useState<Account>({ ...c.accounts.find(a => a.kind === 'credit')! });
  const [withCard, setWithCard] = useState(false);
  const [typing, setTyping] = useState({ debit: false, card: false });
  const [salary, setSalary] = useState('');
  const [balance, setBalance] = useState('');
  const [owed, setOwed] = useState('');
  const [settled, setSettled] = useState(false);
  const [added, setAdded] = useState<{ count: number; months: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<void>) => { setBusy(true); setErr(null); try { await f(); } catch (x) { setErr(String((x as Error).message)); } setBusy(false); };

  // ---- or a copy of another Millim: everything is in it, so only the iPhone is left ----
  const [restored, setRestored] = useState(false);
  const copy = useRestore(async () => {
    const next = await api<AppConfig>('config').catch(() => null);
    if (!next) { location.reload(); return; }
    localStorage.setItem('millim.config', JSON.stringify(next)); localStorage.setItem('millim.start', '1'); useConfig(next);
    setRestored(true); setStep(5); scrollTo(0, 0);
  });

  // ---- what the statements hold ----
  const reading = picked.some(p => p.state === 'reading');
  const all = useMemo(() => combineStatements(readFiles(picked)), [picked]);
  const accountMonths = Object.keys(all.debit), cardMonths = all.credit.map(s => s.month);
  const lines = Object.values(all.debit).reduce((t, l) => t + l.length, 0) + all.credit.reduce((t, s) => t + s.txns.length, 0);
  const has = accountMonths.length + cardMonths.length > 0;
  const last = all.credit.at(-1);
  // the newest statement that can be out: last month's for the account, this month's or last month's for the card
  const lastMonth = new Date(Date.UTC(+cairoToday().slice(0, 4), +cairoToday().slice(5, 7) - 2, 1)).toISOString().slice(0, 7), word = (m: string) => monthName(m).split(' ')[0];
  const newer = ([[accountMonths, 'account'], [cardMonths, 'credit card']] as const).filter(([m]) => m.length && [...m].sort().at(-1)! < lastMonth)
    .map(([m, what]) => `Your ${what} statements stop at ${word([...m].sort().at(-1)!)}. If ${word(lastMonth)}'s is out, add it too.`);

  const useFound = () => {
    const f = all.found;
    if (f.accountNumbers.length) setDebit({ ...debit, numbers: f.accountNumbers });
    if (f.cardNumbers.length) {
      setWithCard(true);
      setCard({ ...card, numbers: f.cardNumbers, creditLimit: f.creditLimit, dueDay: f.dueDay, cycleStartDay: f.closesOn ? cycleFrom(f.closesOn.day) : undefined });
    }
    if (f.salary) setSalary(whole(f.salary.amount));
    // paid already, if the account's statements show it after the card's statement came out
    if (last) setSettled(Object.values(all.debit).flat().filter(t => t.kind === 'card_payment' && t.date.slice(0, 7) >= last.month && t.date >= (last.txns.map(t => t.posted).sort().at(-1) ?? '')).reduce((t, x) => t - x.amount, 0) >= last.amountDue - 1);
    setErr(null); setStep(2); scrollTo(0, 0);
  };

  const clash = withCard ? debit.numbers.find(n => card.numbers.includes(n)) : undefined;
  const cardReady = !withCard || (card.numbers.length > 0 && !!card.creditLimit && !!card.cycleStartDay && !!card.dueDay);
  const ready = (debit.numbers.length > 0 || (withCard && card.numbers.length > 0)) && cardReady && !clash && !typing.debit && !(withCard && typing.card);

  const finish = () => run(async () => {
    const accounts = [debit, withCard ? card : { ...card, numbers: [] }];
    if (num(salary) > 0) await api('settings', { body: { salary: num(salary) } });
    if (has) {
      const before = config(), inputs = await api<CloseInputs>('close/inputs');
      try {
        useConfig({ ...before, accounts });                    // the months are worked out with the accounts you just checked
        const plan = planClose(inputs, { debit: all.debit, credit: withCard ? all.credit : [] });
        if (plan.result.state.lastStatement && settled) plan.result.state.lastStatement.settled = true;
        await saveClose(plan);
      } finally { useConfig(before); }
      setAdded({ count: lines, months: [...accountMonths, ...(withCard ? cardMonths : [])] });
    }
    if (balance.trim() && debit.numbers.length) await api('anchor', { body: { account: debit.id, value: num(balance) } });
    if (owed.trim() && withCard) await api('anchor', { body: { account: card.id, value: num(owed) } });
    // last: from here on, this Millim counts as set up
    const next = await api<AppConfig>('config', { body: { accounts } });
    localStorage.setItem('millim.config', JSON.stringify(next)); localStorage.setItem('millim.start', '1'); useConfig(next);
    // with a history, the places in it that Millim doesn't know come next
    const todo = has ? toName(await api<PlaceList>('places').catch(() => undefined)) : { places: 0, same: 0 };
    setStep(todo.places + todo.same ? 4 : 5); scrollTo(0, 0);
  });
  const amount = (label: string, value: string, set: (v: string) => void, hint: string) => (
    <label class="field"><span>{label}</span>
      <span class="amount-input"><input class="control num" inputMode="decimal" value={value} onInput={e => set((e.target as HTMLInputElement).value)} /><span class="unit">{cur()}</span></span>
      <span class="hint">{hint}</span></label>
  );
  const back = (to: number) => <button class="btn" disabled={busy} onClick={() => { setErr(null); setStep(to); scrollTo(0, 0); }}>Back</button>;

  const of = has || picked.length ? 5 : 4;

  if (step === 1 && (copy.info || copy.err)) return (
    <Frame title="Restore your copy" sub={copy.info ? 'Everything in it comes back: your history, places, people and settings.' : 'Nothing was changed.'}>
      {copy.info && <CopyFacts info={copy.info} />}
      {copy.err && <p class="error-line">{copy.err}</p>}
      {copy.share !== null ? <span class="bar"><i style={{ width: `${copy.share * 100}%` }} /></span> : <ChooseCopy words="Choose another file" onChange={copy.choose} />}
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
      {has && !reading && newer.length > 0 && <p class="note">{newer.join(' ')}</p>}
      {!reading && all.notes.map(n => <p class="note" key={n}>{n}</p>)}
      {picked.length > 0
        ? <div class="row-actions"><button class="btn primary" disabled={!has || reading} onClick={useFound}>{reading ? 'Reading…' : 'Continue'}</button></div>
        : <><button type="button" class="link sm" onClick={() => setStep(2)}>I don't have any statements</button>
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
        <label class="field"><span>Credit limit</span>
          <span class="amount-input"><input class="control num" inputMode="decimal" value={card.creditLimit ? whole(card.creditLimit) : ''} onInput={e => { const v = num((e.target as HTMLInputElement).value); setCard({ ...card, creditLimit: v > 0 ? v : undefined }); }} /><span class="unit">{cur()}</span></span></label>
        <div class="field-row">
          <DaySelect label="Statement closes on" value={closesOn(card.cycleStartDay)} onChange={d => setCard({ ...card, cycleStartDay: cycleFrom(d) })} />
          <DaySelect label="Payment due on" value={card.dueDay} onChange={d => setCard({ ...card, dueDay: d })} />
        </div>
        <span class="hint">{!cardMonths.length ? 'Both days are on your card statement.' : all.found.closesOn?.sure ? 'The closing day is worked out from the dates on your statements.' : 'Your statements don\'t show the exact closing day, so check that one.'}</span>
        {!cardMonths.length && has && <p class="note">You haven't added a statement for this card. Your usual month waits for one, because half your spending would be missing.</p>}
      </>}
      {clash && <p class="error-line">••{clash} is on both accounts. Remove it from one.</p>}
      <div class="row-actions">{back(1)}<button class="btn primary" disabled={!ready} onClick={() => { setStep(3); scrollTo(0, 0); }}>Continue</button></div>
    </Frame>
  );
  if (step === 3) return (
    <Frame step={3} of={of} title="Where you stand today" sub={has ? 'Your statements stop before today, so these come from you. All optional.' : 'All optional. You can add or change these later in Settings.'}>
      {debit.numbers.length > 0 && amount('Balance now', balance, setBalance, `As the ${c.bank} app shows it. Messages count from here.`)}
      {withCard && amount('Owed on the credit card now', owed, setOwed, 'The total, not only the last statement.')}
      {withCard && last && last.amountDue > 0 && <label class="set-row static boxed"><span class="set-label">{monthName(last.month).split(' ')[0]}'s card statement is paid<span class="sub num">{money(last.amountDue)} {cur()}</span></span>
        <input type="checkbox" role="switch" checked={settled} onChange={e => setSettled((e.target as HTMLInputElement).checked)} /></label>}
      {amount('Monthly salary', salary, setSalary, all.found.salary ? 'From your last statement. Change it if it has changed since.' : 'If it arrives without a message, Millim recognises it by this amount.')}
      {err && <p class="error-line">{err}</p>}
      <div class="row-actions">{back(2)}<button class="btn primary" disabled={busy} onClick={finish}>{busy ? (has ? 'Building your history…' : 'Saving…') : 'Continue'}</button></div>
    </Frame>
  );
  if (step === 4) return (
    <Frame step={4} of={of} title="Name your places" sub="One tap each. Every payment there changes, past and future.">
      <NamePlaces done="Continue" onDone={() => { setStep(5); scrollTo(0, 0); }} />
    </Frame>
  );
  return (
    <Frame step={restored ? undefined : of} of={of} title="Connect your iPhone" sub={restored ? 'Your copy is restored. Connect your iPhone to this Millim, so new messages arrive here.' : added ? `Your history is in: ${whole(added.count)} transactions, ${monthSpan(added.months)}. From now on, bank messages keep it going.` : 'So that new payments arrive by themselves.'}>
      <ConnectPhone watch />
      <div class="row-actions"><button class="btn primary" onClick={onDone}>Open Millim</button></div>
      <p class="hint">Not now? You'll find these steps in Settings, under iPhone shortcut.</p>
    </Frame>
  );
}
