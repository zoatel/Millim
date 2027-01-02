// Settings — like the iPhone's: short grouped lists, each row showing its value; tapping a row opens one small
// sheet to change that one thing. Quick switches (theme, hide amounts) stay in the list.
import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { ChevronRight, X } from 'lucide-preact';
import { api, signOut, type Summary } from '../api.ts';
import { cairoToday, cur, MINUS, money, MONTHS, shortDate, when, whole } from '../format.ts';
import { ask, ErrorLine, Fold, Seg, Sheet, Skeleton, toast, useApi } from '../ui.tsx';
import { DownloadSheet, RestoreSheet } from '../copy.tsx';
import { DevicesSheet } from '../devices.tsx';
import type { Devices } from '../../../src/devices.ts';
import { ReportSheet } from '../report.tsx';
import { UpdateSheet, useUpdate } from '../update.tsx';
import { canAddHome, startAddHome } from '../device.ts';
import { allTyped, AmountBox, cardLacks, ConnectPhone, closesOn, DaySelect, DigitChips, NumField, ordinal } from '../setupParts.tsx';
import { cycleFrom } from '../accounts.ts';
import { getPrivate, getTheme, setPrivate, setTheme, type Theme } from '../prefs.ts';
import { choiceId, eachDay, partsOf, SalaryDays, SalaryField, salaryBody, type SalaryPick } from '../salary.tsx';
import { storeFrom, type CloseInputs } from '../statementFiles.tsx';
import { MARKETS, SHOP_SOURCE } from '../../../src/assets/quotes.ts';
import { payChoices, payOf, type PayFrom } from '../../../src/ledger/salary.ts';
import { idOf, inUse, useConfig, type Account, type AppConfig } from '../../../src/config.ts';

interface SettingsData {
  policy: { salary: number; salaryParts?: number[]; salaryDays?: number[]; oneOffThreshold: number }; salaryFrom?: PayFrom | null; defaults: { salary: number; oneOffThreshold: number };
  unknownCards?: { last4: string; count: number }[]; lastSms: string | null; lastCopy?: string | null; coverage: Record<string, string>; pricesAt: string | null;
  anchors: Record<'current' | 'credit', { at: string; value: number } | null>;
}
type Open = { kind: 'devices' } | { kind: 'update' } | { kind: 'download' } | { kind: 'restore' } | { kind: 'salary' } | { kind: 'oneOff' } | { kind: 'balance' } | { kind: 'bank' } | { kind: 'account'; id: string } | { kind: 'household' } | { kind: 'fees' } | { kind: 'guess' } | { kind: 'sorting' } | { kind: 'prices' } | { kind: 'phone' } | { kind: 'report' } | null;

const THEMES: { id: Theme; name: string }[] = [{ id: 'system', name: 'Auto' }, { id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }];
const cityOf = (tz: string) => tz.split('/').at(-1)!.replace(/_/g, ' ');
const refreshAll = () => dispatchEvent(new Event('millim:refresh'));

export function Settings({ onChange, start }: { onChange: () => void; start?: string }) {
  const settings = useApi<SettingsData>('settings');
  const setup = useApi<AppConfig>('config');
  const sum = useApi<Summary>('summary'), devices = useApi<Devices>('devices');
  const update = useUpdate(), newer = !!update && (update.going !== null || update.fresh.length > 0);
  const [theme, setThemeState] = useState(getTheme());
  const [hidden, setHidden] = useState(getPrivate());
  const [open, setOpen] = useState<Open>(start === 'phone' ? { kind: start } : null); // #/settings/phone: from the QR code or "Finish setting up"
  const s = settings.data, c = setup.data;
  const fresh = !settings.loading && !setup.loading; // a sheet starts from what the server has now, never from an older copy
  const changed = () => { settings.reload(); setup.reload(); sum.reload(); onChange(); refreshAll(); };
  const saved = () => { setOpen(null); toast('Saved'); changed(); };
  const credit = c?.accounts.find(a => a.kind === 'credit'), current = c?.accounts.find(a => a.kind === 'current');

  return (
    <div class="screen narrow">
      <header class="title-row"><div><h1>Settings</h1></div></header>
      {(settings.error || setup.error) && <ErrorLine error={(settings.error || setup.error)!} retry={() => { settings.reload(); setup.reload(); }} />}
      {s && <Status s={s} onFix={() => setOpen({ kind: 'phone' })} />}
      {!!s?.unknownCards?.length && (
        <div class="set-status warn"><span class="dot" aria-hidden="true" />
          <span><b>{s.unknownCards.length === 1 ? `Card ••${s.unknownCards[0].last4} isn't set up` : "Some cards aren't set up"}</b>
            <span class="sub">{s.unknownCards.map(x => `••${x.last4}: ${x.count} ${x.count === 1 ? 'message' : 'messages'}`).join(' · ')}. They're saved but not counted. If it's yours, add the digits under Current account or Credit card.</span></span></div>
      )}

      {newer && <SetGroup><SetRow label={update.going ? 'Updating Millim' : 'New version of Millim'} value={update.slow ? "Didn't arrive" : update.going ? 'A few minutes' : 'Update'} onClick={() => setOpen({ kind: 'update' })} /></SetGroup>}

      <SetGroup title="Your money">
        <SetRow label="Monthly salary" value={s ? (s.policy.salary > 0 ? `${whole(s.policy.salary)} ${cur()}` : 'Not set') : '…'} onClick={() => setOpen({ kind: 'salary' })} />
        {!c ? <div class="set-row static"><Skeleton /></div> : <>
          {current && <SetRow label="Current account" value={current.numbers.length ? current.numbers.map(n => `••${n}`).join(' ') : 'Add the card digits'} warn={!current.numbers.length} onClick={() => setOpen({ kind: 'account', id: current.id })} />}
          {credit && <SetRow label="Credit card" value={credit.numbers.length ? `••${credit.numbers.join(' ••')}` : 'None'} onClick={() => setOpen({ kind: 'account', id: credit.id })} />}
        </>}
        <SetRow label="Fix a balance" value="" onClick={() => setOpen({ kind: 'balance' })} />
      </SetGroup>

      <SetGroup title="Where the numbers come from">
        <SetRow label="iPhone shortcut" value="" onClick={() => setOpen({ kind: 'phone' })} />
        <a class="set-row" href="#/statements"><span class="set-label">Statements</span>
          <span class="set-value">{!s ? '…' : s.coverage[idOf('current')] ? `Up to ${shortDate(s.coverage[idOf('current')])}` : 'None yet'}</span><ChevronRight size={16} aria-hidden="true" /></a>
      </SetGroup>

      <SetGroup title="Your data">
        <SetRow label="Download a copy" value={!s ? '…' : s.lastCopy ? `Last on ${shortDate(s.lastCopy)}` : 'Not yet'} onClick={() => setOpen({ kind: 'download' })} />
        <SetRow label="Restore a copy" value="" onClick={() => setOpen({ kind: 'restore' })} />
        <SetRow label="Signed-in devices" value={devices.data ? String(devices.data.devices.length + (devices.data.shared?.here ? 1 : 0)) : ''} onClick={() => setOpen({ kind: 'devices' })} />
      </SetGroup>

      <SetGroup title="On this device">
        {canAddHome() && <SetRow label="Add to your Home Screen" value="" onClick={() => startAddHome().catch(e => toast(String((e as Error).message)))} />}
        <div class="set-row static">
          <span class="set-label">Theme</span>
          <Seg compact label="Theme" value={theme} options={THEMES} onChange={t => { setTheme(t); setThemeState(t); }} />
        </div>
        <label class="set-row static">
          <span class="set-label">Hide amounts<span class="sub">Press and hold a number to see it</span></span>
          <input type="checkbox" role="switch" checked={hidden} onChange={e => { const on = (e.target as HTMLInputElement).checked; setPrivate(on); setHidden(on); }} />
        </label>
      </SetGroup>

      <section class="set-group"><div class="set-list"><Fold title="More settings">
        {!c ? <div class="set-row static"><Skeleton /></div> : <>
          <SetRow label="Shared shopping" value={c.household.enabled ? `On, ${c.household.who}` : 'Off'} onClick={() => setOpen({ kind: 'household' })} />
          <SetRow label="One-offs start at" value={s ? `${whole(s.policy.oneOffThreshold)} ${cur()}` : '…'} onClick={() => setOpen({ kind: 'oneOff' })} />
          <SetRow label="Money without a message" value="" onClick={() => setOpen({ kind: 'guess' })} />
          <SetRow label="Bank fees" value="" onClick={() => setOpen({ kind: 'fees' })} />
          <SetRow label="Bank and time zone" value={`${c.bank}, ${cityOf(c.timeZone)}`} onClick={() => setOpen({ kind: 'bank' })} />
          <SetRow label="Prices" value={s?.pricesAt ? when(s.pricesAt.replace(' ', 'T')) : ''} onClick={() => setOpen({ kind: 'prices' })} />
          <SetRow label="Sort new places" value={c.sorting.ai ? 'By itself' : 'Off'} onClick={() => setOpen({ kind: 'sorting' })} />
          <WidgetSwitch c={c} field="showOwed" label={c.household.enabled ? `Widget: show what ${c.household.who} owe` : "Widget: show what's owed to you"} onSaved={changed} />
          <WidgetSwitch c={c} field="incomeInRecent" label="Show salary and interest in Latest" onSaved={changed} />
          <button class="set-row" onClick={() => { refreshAll(); onChange(); api('summary').then(() => toast('Up to date'), () => {}); }}><span class="set-label">Refresh data now</span></button>
        </>}
      </Fold></div></section>

      <SetGroup>
        <SetRow label="Help improve Millim" value="" onClick={() => setOpen({ kind: 'report' })} />
        {update && !newer && <SetRow label="Version" value="Up to date" onClick={() => setOpen({ kind: 'update' })} />}
        <button class="set-row danger" onClick={async () => { const way = !devices.data || devices.data.password || !!devices.data.shared; if (await ask({ title: 'Sign out on this device?', text: way ? 'You need your password or token to sign in again. Your data stays on your server.' : "There's no password to sign in with again. First add a secret called SETUP_PASSWORD to your Millim in Cloudflare.", yes: way ? 'Sign out' : 'Sign out anyway', danger: true })) await signOut(); }}>
          <span class="set-label">Sign out</span></button>
      </SetGroup>

      {open?.kind === 'update' && update && <UpdateSheet u={update} onClose={() => setOpen(null)} onDownload={() => setOpen({ kind: 'download' })} />}
      {open?.kind === 'devices' && <DevicesSheet onClose={() => { setOpen(null); devices.reload(); }} onPhone={() => setOpen({ kind: 'phone' })} />}
      {open?.kind === 'report' && <ReportSheet onClose={() => setOpen(null)} />}
      {open?.kind === 'download' && <DownloadSheet onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.kind === 'restore' && <RestoreSheet onClose={() => setOpen(null)} onDownload={() => setOpen({ kind: 'download' })} />}
      {open?.kind === 'salary' && fresh && s && <SalarySheet s={s} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.kind === 'oneOff' && fresh && s && <AmountSheet title="One-offs start at" value={s.policy.oneOffThreshold} field="oneOffThreshold" onClose={() => setOpen(null)} onSaved={saved}
        help="A single purchase of at least this much is kept out of your usual month, like a phone or a trip." />}
      {open?.kind === 'balance' && fresh && s && <BalanceSheet s={s} summary={sum.data} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.kind === 'bank' && fresh && c && <BankSheet c={c} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.kind === 'account' && fresh && c && <AccountSheet c={c} id={open.id} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.kind === 'household' && fresh && c && <HouseholdSheet c={c} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.kind === 'fees' && fresh && c && <FeesSheet c={c} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.kind === 'guess' && fresh && c && <GuessSheet c={c} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.kind === 'phone' && <Sheet title="iPhone shortcut" onClose={() => setOpen(null)}><ConnectPhone manage watch={start === 'phone' || !s?.lastSms} /></Sheet>}
      {open?.kind === 'sorting' && c && <SortingSheet c={c} onClose={() => setOpen(null)} onSaved={saved} />}
      {open?.kind === 'prices' && fresh && c && <PricesSheet c={c} onClose={() => setOpen(null)} onSaved={saved} />}
    </div>
  );
}

/** "Everything's coming in": the one thing to know first. When it isn't, a tap shows the steps. */
function Status({ s, onFix }: { s: SettingsData; onFix: () => void }) {
  const days = s.lastSms ? Math.floor((Date.parse(cairoToday()) - Date.parse(s.lastSms.slice(0, 10))) / 864e5) : Infinity;
  const inside = (title: string, sub: string) => <><span class="dot" aria-hidden="true" /><span><b>{title}</b><span class="sub">{sub}</span></span></>;
  if (days <= 3) return <div class="set-status ok">{inside('Bank messages are coming in', `Last one ${when(s.lastSms!)}`)}</div>;
  return <button class="set-status warn" onClick={onFix}>{s.lastSms ? inside(`No bank message for ${days} days`, `Last one ${when(s.lastSms)}. If you paid something since, check the shortcut.`)
    : inside('No bank message yet', 'Connect your iPhone, so that they arrive.')}<ChevronRight size={16} aria-hidden="true" /></button>;
}

function SetGroup({ title, note, children }: { title?: string; note?: string; children: ComponentChildren }) {
  return (
    <section class="set-group">
      {title && <h2>{title}</h2>}
      <div class="set-list">{children}</div>
      {note && <p class="set-note">{note}</p>}
    </section>
  );
}

function SetRow({ label, value, onClick, warn }: { label: string; value: string; onClick: () => void; warn?: boolean }) {
  return (
    <button class="set-row" onClick={onClick}>
      <span class="set-label">{label}</span><span class={`set-value${warn ? ' warn' : ''}`}>{value}</span><ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

function useSave(onSaved: () => void) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await f(); onSaved(); } catch (x) { setErr(String((x as Error).message)); setBusy(false); } };
  return { busy, err, run };
}
const footer = (onClose: () => void, busy: boolean, ok: boolean, save: () => void, label = 'Save') => <>
  <span class="grow" /><button class="btn" onClick={onClose}>Cancel</button>
  <button class="btn primary" disabled={busy || !ok} onClick={save}>{busy ? 'Saving…' : label}</button>
</>;

function AmountSheet({ title, value, field, help, onClose, onSaved }: { title: string; value: number; field: 'oneOffThreshold'; help: string; onClose: () => void; onSaved: () => void }) {
  const [v, setV] = useState<number | undefined>(value);
  const { busy, err, run } = useSave(onSaved);
  return (
    <Sheet title={title} onClose={onClose} footer={footer(onClose, busy, v !== undefined && v > 0 && v !== value, () => run(() => api('settings', { body: { [field]: v } })))}>
      <NumField label={title} big value={value || undefined} placeholder="Type the amount" onChange={setV} />
      <p class="hint">{help} A change counts from this month on; closed months stay as they are.</p>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

/** The same question as in the setup, from the statements already added. */
function SalarySheet({ s, onClose, onSaved }: { s: SettingsData; onClose: () => void; onSaved: () => void }) {
  const inputs = useApi<CloseInputs>('close/inputs'), choices = useMemo(() => (inputs.data ? payChoices(storeFrom(inputs.data.statements).debit) : []), [inputs.data]);
  const now = choices.find(c => payOf(c) === s.policy.salary && (c.from?.name ?? '') === (s.salaryFrom?.name ?? ''));
  const [picked, setPicked] = useState<SalaryPick | null>(null), v = picked ?? (now ? { which: choiceId(now) } : { which: 'other', amount: s.policy.salary });
  // the day is saved by itself when only it was changed: who pays you, and how much, stays as it was
  const [days, setDays] = useState(s.policy.salaryDays ?? []), parts = picked ? partsOf(picked, choices) : s.policy.salaryParts ?? (s.policy.salary > 0 ? [s.policy.salary] : []);
  const moved = eachDay(parts, days).some((d, i) => d !== (s.policy.salaryDays?.[i] ?? 0));
  const { busy, err, run } = useSave(onSaved), body = picked ? salaryBody({ ...picked, days }, choices) : moved ? { salaryDays: eachDay(parts, days) } : undefined;
  return (
    <Sheet title="Monthly salary" onClose={onClose} footer={footer(onClose, busy, !!body && !('salary' in body && Number.isNaN(body.salary)), () => run(() => api('settings', { body })))}>
      {inputs.loading && !inputs.data ? <Skeleton h={160} /> : <><SalaryField choices={choices} value={v} onChange={setPicked} /><SalaryDays parts={parts} value={days} onChange={setDays} /></>}
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

/** The same sheet on another screen: Coming up opens it in place, to set the day. */
export function SetSalary({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { data: s, error, loading, reload } = useApi<SettingsData>('settings');
  return error ? <Sheet title="Monthly salary" onClose={onClose}><ErrorLine error={error} retry={reload} /></Sheet> : s && !loading ? <SalarySheet s={s} onClose={onClose} onSaved={onSaved} /> : null;
}

/** A balance read in the bank's app pins Millim's running balance; the difference becomes a charge or deposit the bank didn't text about. */
function BalanceSheet({ s, summary, onClose, onSaved }: { s: SettingsData; summary: Summary | null; onClose: () => void; onSaved: () => void }) {
  const mine = inUse().map(a => a.kind);
  const [which, setWhich] = useState<'current' | 'credit'>(mine[0] ?? 'current');
  const [v, setV] = useState<number | undefined>();
  const { busy, err, run } = useSave(onSaved);
  const now = which === 'current' ? summary?.accounts.current.balance : summary?.accounts.credit.owed;
  const last = s.anchors[which];
  return (
    <Sheet title="Fix a balance" onClose={onClose} footer={footer(onClose, busy, v !== undefined && !Number.isNaN(v), () => run(() => api('anchor', { body: { account: idOf(which), value: v } })))}>
      {mine.length > 1 && <Seg label="Which balance" value={which} options={[{ id: 'current', name: 'Current account' }, { id: 'credit', name: 'Credit card' }]} onChange={w => { setWhich(w); setV(undefined); }} />}
      <div class="owe-total"><span>{which === 'current' ? 'Millim says' : 'Millim says you owe'}</span><span class="num">{now === undefined ? '…' : `${now < 0 ? MINUS : ''}${money(now)}`}</span></div>
      <NumField key={which} label={which === 'current' ? 'Balance in your bank app' : 'Total owed in your bank app'} placeholder="Type the amount" minus onChange={setV} />
      <p class="hint">Only when the two differ. The difference is recorded as a charge or deposit the bank didn't text about.{last ? ` Last fixed ${when(last.at)}.` : ''}</p>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

function BankSheet({ c, onClose, onSaved }: { c: AppConfig; onClose: () => void; onSaved: () => void }) {
  const [bank, setBank] = useState(c.bank);
  const [tz, setTz] = useState(c.timeZone);
  const [currency, setCurrency] = useState(c.currency);
  const phone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [c.timeZone];
  const { busy, err, run } = useSave(onSaved);
  const save = () => run(() => saveSetup({ bank: bank.trim(), timeZone: tz, currency: currency.trim().toUpperCase() }));
  return (
    <Sheet title="Bank" onClose={onClose} footer={footer(onClose, busy, !!bank.trim() && !!currency.trim() && (bank.trim() !== c.bank || tz !== c.timeZone || currency.trim().toUpperCase() !== c.currency), save)}>
      <label class="field"><span>Bank name</span><input class="control" value={bank} onInput={e => setBank((e.target as HTMLInputElement).value)} /></label>
      <label class="field"><span>Time zone</span>
        <select class="control" value={tz} onChange={e => setTz((e.target as HTMLSelectElement).value)}>
          {(zones.includes(tz) ? zones : [tz, ...zones]).map(z => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
        </select>
      </label>
      {phone && phone !== tz && <button class="link sm" onClick={() => setTz(phone)}>Use this device's time zone ({cityOf(phone)})</button>}
      <p class="hint">Days and times in Millim (today, a purchase's time, when a month ends) follow this time zone.</p>
      <label class="field"><span>Your currency</span><input class="control" value={currency} maxLength={3} autoCapitalize="characters" onInput={e => setCurrency((e.target as HTMLInputElement).value)} />
        <span class="hint">Amounts in it are your spending; anything else is a foreign charge.</span></label>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

export function AccountSheet({ c, id, onClose, onSaved }: { c: AppConfig; id: string; onClose: () => void; onSaved: () => void }) {
  const a0 = c.accounts.find(a => a.id === id)!, others = c.accounts.filter(x => x.id !== id).flatMap(x => x.numbers);
  const [a, setA] = useState<Account>({ ...a0, numbers: [...a0.numbers] });
  const [typing, setTyping] = useState(false);
  const [tried, setTried] = useState(false);
  const { busy, err, run } = useSave(onSaved);
  const isCredit = a.kind === 'credit', clash = a.numbers.find(n => others.includes(n));
  const lacks = clash ? `••${clash} is already on your other account.` : typing ? 'Type all 4 digits.' : a.numbers.length ? (isCredit ? cardLacks(a) : '')
    : others.length ? '' : 'Millim needs the last 4 digits of at least one account.';   // without any, it would start its setup again
  const changed = typing || JSON.stringify(a) !== JSON.stringify(a0);
  const save = () => (lacks ? setTried(true) : run(() => saveSetup({ accounts: [a] })));   // the other account stays as the server has it
  return (
    <Sheet title={isCredit ? 'Credit card' : 'Current account'} onClose={onClose} footer={footer(onClose, busy, changed && allTyped(a), save)}>
      <div class="field"><span>{isCredit ? 'Card digits' : 'Card and account digits'}</span>
        <DigitChips label="Last 4 digits" value={a.numbers} onChange={numbers => setA({ ...a, numbers })} onPending={setTyping} />
        <span class="hint">{isCredit ? 'The last 4 digits on the card.' : 'Your debit card and your account number often end differently: add both.'}</span>
      </div>
      <label class="field"><span>{isCredit ? 'Card name' : 'Name in lists'}</span><input class="control" value={a.short} maxLength={20} onInput={e => setA({ ...a, short: (e.target as HTMLInputElement).value })} /></label>
      {isCredit && <>
        <NumField label="Credit limit" value={a.creditLimit} onChange={creditLimit => setA({ ...a, creditLimit })} />
        <div class="field-row">
          <DaySelect label="Statement closes on" value={closesOn(a.cycleStartDay)} onChange={d => setA({ ...a, cycleStartDay: cycleFrom(d) })} />
          <DaySelect label="Payment due on" value={a.dueDay} onChange={d => setA({ ...a, dueDay: d })} />
        </div>
        <p class="hint">From your card statement: the day it closes each month, and the day the payment is due.</p>
        <fieldset class="field"><legend>Automatic payment</legend>
          <Seg label="Automatic payment" value={a.autopay ?? 'off'} options={[{ id: 'off', name: 'Off' }, { id: 'minimum', name: 'Minimum' }, { id: 'full', name: 'Full' }]} onChange={v => setA({ ...a, autopay: v === 'off' ? undefined : v })} />
          <span class="hint">{a.autopay === 'full' ? 'The bank takes the whole bill on the due day.' : a.autopay === 'minimum' ? 'The bank takes the minimum on the due day. The rest is yours to pay.' : 'You pay the bill yourself.'}</span>
        </fieldset>
        <div class="field-row">
          <NumField label="Yearly fee" placeholder="None" value={a.yearlyFee?.amount} onChange={v => setA({ ...a, yearlyFee: v === undefined || v === 0 ? undefined : { amount: v, month: a.yearlyFee?.month ?? 1 } })} />
          {a.yearlyFee && <label class="field"><span>On the statement of</span><select class="control" value={a.yearlyFee.month} onChange={e => setA({ ...a, yearlyFee: { ...a.yearlyFee!, month: Number((e.target as HTMLSelectElement).value) } })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>}
        </div>
      </>}
      {lacks && (tried || clash) && <p class="error-line" role="alert">{lacks}</p>}
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

/** A switch that saves at once: what the widget shows. */
function WidgetSwitch({ c, field, label, onSaved }: { c: AppConfig; field: 'showOwed' | 'incomeInRecent'; label: string; onSaved: () => void }) {
  const [on, setOn] = useState(c.widget[field]);
  const [busy, setBusy] = useState(false);
  const flip = async (v: boolean) => {
    setOn(v); setBusy(true);
    try { await saveSetup({ widget: { [field]: v } as Partial<AppConfig['widget']> as AppConfig['widget'] }); onSaved(); }   // only this switch: the other may just have changed
    catch { setOn(!v); toast("Couldn't save that. Try again."); }
    setBusy(false);
  };
  return (
    <label class="set-row static">
      <span class="set-label">{label}</span>
      <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={e => flip((e.target as HTMLInputElement).checked)} />
    </label>
  );
}

const SHARED_CHOICES = ['Groceries', 'Food Delivery', 'Shopping', 'Clothing', 'Health', 'Bills & Phone', 'Transport', 'Food & Drinks'];

/** Shared shopping on your card: who pays it back, which card, what counts, and Apple Pay. */
function HouseholdSheet({ c, onClose, onSaved }: { c: AppConfig; onClose: () => void; onSaved: () => void }) {
  const [h, setH] = useState({ ...c.household, categories: [...c.household.categories] });
  const { busy, err, run } = useSave(onSaved);
  const cards = c.accounts;
  const card = h.account ?? c.accounts.find(a => a.kind === 'credit')?.id;
  const toggle = (cat: string) => setH({ ...h, categories: h.categories.includes(cat) ? h.categories.filter(x => x !== cat) : [...h.categories, cat] });
  const changed = JSON.stringify(h) !== JSON.stringify(c.household);
  const save = () => run(() => saveSetup({ household: h }));
  return (
    <Sheet title="Shared shopping" onClose={onClose} footer={footer(onClose, busy, changed && !!h.who.trim() && (!h.enabled || h.categories.length > 0), save)}>
      <label class="set-row static boxed">
        <span class="set-label">Someone else uses my card for shared shopping<span class="sub">They pay you back, by transfer or in cash.</span></span>
        <input type="checkbox" role="switch" checked={h.enabled} onChange={e => setH({ ...h, enabled: (e.target as HTMLInputElement).checked })} />
      </label>
      <label class="field"><span>Who pays you back</span><input class="control" value={h.who} placeholder="parents, family, Mum…" onInput={e => setH({ ...h, who: (e.target as HTMLInputElement).value })} />
        <span class="hint">As you'd say it: Millim shows "Owed by {h.who.trim() || '…'}".</span></label>
      {h.enabled && <>
        <label class="field"><span>The card they use</span>
          <select class="control" value={card} onChange={e => setH({ ...h, account: (e.target as HTMLSelectElement).value })}>
            {cards.map(a => <option key={a.id} value={a.id}>{a.numbers[0] ? `${a.short} ••${a.numbers[0]}` : a.short}</option>)}
          </select></label>
        <div class="field"><span>What counts as shared shopping</span>
          <div class="chips wrap">{SHARED_CHOICES.map(cat => <button type="button" key={cat} class={`chip${h.categories.includes(cat) ? ' on' : ''}`} aria-pressed={h.categories.includes(cat)} onClick={() => toggle(cat)}>{cat}</button>)}</div>
        </div>
        <label class="set-row static boxed">
          <span class="set-label">Not when paid with Apple Pay<span class="sub">If you pay with your phone, it was you, not them.</span></span>
          <input type="checkbox" role="switch" checked={h.excludeApplePay} onChange={e => setH({ ...h, excludeApplePay: (e.target as HTMLInputElement).checked })} />
        </label>
        <p class="hint">Applies to this month and to months you close from now on. Anything you label "Household" yourself always counts.</p>
      </>}
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

const saveSetup = async (body: Partial<AppConfig>) => { const next = await api<AppConfig>('config', { body }); localStorage.setItem('millim.config', JSON.stringify(next)); useConfig(next); };

/** The bank's charges that come without an SMS. Millim uses them to explain a balance that moved by itself. */
function FeesSheet({ c, onClose, onSaved }: { c: AppConfig; onClose: () => void; onSaved: () => void }) {
  const was = c.fees, [f, setF] = useState(was), set = (x: Partial<AppConfig['fees']>) => setF(now => ({ ...now, ...x }));
  const [fixed, setFixed] = useState(() => was.knownFees.map((k, id) => ({ ...k, id })));   // each row keeps its own fields when another is removed
  const [word, setWord] = useState('');
  const { busy, err, run } = useSave(onSaved);
  const words = [...new Set([...f.foreignMerchants, word.trim().toLowerCase()])].filter(Boolean);   // also the one still being typed
  const next = { ...f, foreignMerchants: words, knownFees: fixed.map(({ amount, name }) => ({ amount, name })) }, changed = JSON.stringify(next) !== JSON.stringify({ ...was, knownFees: was.knownFees.map(({ amount, name }) => ({ amount, name })) });
  const instapay = (k: 'percent' | 'min' | 'max', label: string, unit: string) => <NumField label={label} unit={unit} value={was.instapay[k]} whenEmpty={was.instapay[k]} onChange={v => setF(now => ({ ...now, instapay: { ...now.instapay, [k]: v } }))} />;
  return (
    <Sheet title="Bank fees" onClose={onClose} footer={footer(onClose, busy, changed && allTyped(next), () => run(() => saveSetup({ fees: next })))}>
      <p class="meta-line flush">Charges {c.bank} takes without a message. They come set for {c.bank}; change them only if your account is different.</p>
      <div class="field-row">{instapay('percent', 'InstaPay fee', '%')}{instapay('min', 'At least', c.currency)}{instapay('max', 'At most', c.currency)}</div>
      <NumField label="Another bank's ATM" value={was.otherBankAtm} whenEmpty={0} onChange={v => set({ otherBankAtm: v })} hint={`${c.bank}'s own ATMs are free.`} />
      <NumField label="Foreign company on the credit card" unit="%" value={was.foreignPercent} whenEmpty={0} onChange={v => set({ foreignPercent: v })} hint="Charged even in your currency, rounded down." />
      <div class="field"><span>Foreign companies</span>
        <div class="chip-input">
          {f.foreignMerchants.map(m => <span class="num-chip" key={m}>{m}<button type="button" aria-label={`Remove ${m}`} onClick={() => set({ foreignMerchants: f.foreignMerchants.filter(x => x !== m) })}><X size={13} /></button></span>)}
          <input aria-label="Add a foreign company" placeholder="Add a name" autoCapitalize="off" enterKeyHint="done" value={word} onInput={e => setWord((e.target as HTMLInputElement).value)}
            onKeyDown={e => { if (e.key === 'Enter' && word.trim()) { e.preventDefault(); set({ foreignMerchants: words }); setWord(''); } }} />
        </div>
        <span class="hint">A word from the company's name, like "netflix".</span>
      </div>
      <div class="field"><span>Account fees with a fixed amount</span>
        <ul class="fee-list">
          {fixed.map(k => { const change = (x: Partial<typeof k>) => setFixed(now => now.map(y => (y.id === k.id ? { ...y, ...x } : y))); return (
            <li key={k.id}>
              <input class="control" aria-label="Fee name" placeholder="Name" maxLength={40} value={k.name} onInput={e => change({ name: (e.target as HTMLInputElement).value })} />
              <AmountBox label={`Amount of ${k.name || 'this fee'}`} unit="" placeholder="0" value={k.amount || undefined} whenEmpty={0} onChange={amount => change({ amount })} />
              <button type="button" class="icon-btn" aria-label={`Remove ${k.name || 'this fee'}`} onClick={() => setFixed(fixed.filter(y => y.id !== k.id))}><X size={14} /></button>
            </li>); })}
        </ul>
        <button type="button" class="link sm" onClick={() => setFixed([...fixed, { id: Date.now(), name: '', amount: 0 }])}>Add a fee</button>
      </div>
      <NumField label="Monthly card charge" value={was.cardInsurance} whenEmpty={0} onChange={v => set({ cardInsurance: v })} hint="Charged near the start or end of the month, like card insurance. 0 if you have none." />
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

/** How Millim names money that moved without a message, before you review it. */
function GuessSheet({ c, onClose, onSaved }: { c: AppConfig; onClose: () => void; onSaved: () => void }) {
  const [g, setG] = useState({ ...c.guess });
  const amount = (k: 'interestUpTo' | 'depositFrom' | 'smallCardFeeUnder', label: string, hint?: string) => <NumField label={label} value={c.guess[k]} whenEmpty={c.guess[k]} hint={hint} onChange={v => setG(now => ({ ...now, [k]: v }))} />;
  const { busy, err, run } = useSave(onSaved);
  const days = Array.from({ length: 31 }, (_, i) => i + 1);
  return (
    <Sheet title="Money without a message" onClose={onClose} footer={footer(onClose, busy, JSON.stringify(g) !== JSON.stringify(c.guess) && allTyped(g), () => run(() => saveSetup({ guess: g })))}>
      <p class="meta-line flush">When the balance moves and no message explains it, Millim names it like this. Anything it isn't sure about goes to Review.</p>
      {amount('interestUpTo', 'Money in, up to this much, is interest')}
      {amount('depositFrom', 'Money in, from this much, is a deposit to review')}
      <label class="field"><span>…and probably your salary, from the</span>
        <select class="control" value={g.salaryFromDay} onChange={e => setG({ ...g, salaryFromDay: Number((e.target as HTMLSelectElement).value) })}>
          {days.map(d => <option key={d} value={d}>{ordinal(d)} of the month</option>)}</select>
        <span class="hint">Your usual salary is recognised by its amount. This is for a month when it's different.</span></label>
      {amount('smallCardFeeUnder', 'A card charge under this is a small bank fee', 'Like stamp duty.')}
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** When prices are fetched: once a day, at the market's closing hour; its shares only on its trading days. */
function SortingSheet({ c, onClose, onSaved }: { c: AppConfig; onClose: () => void; onSaved: () => void }) {
  const [ai, setAi] = useState(c.sorting.ai), { busy, err, run } = useSave(onSaved);
  return (
    <Sheet title="Sort new places" onClose={onClose} footer={footer(onClose, busy, ai !== c.sorting.ai, () => run(() => saveSetup({ sorting: { ai } })))}>
      <label class="set-row static boxed"><span class="set-label">Sort them by itself<span class="sub">With the AI in your own Cloudflare account</span></span>
        <input type="checkbox" role="switch" checked={ai} onChange={e => setAi((e.target as HTMLInputElement).checked)} /></label>
      <p class="hint">Only the names of shops are sent to it, never amounts, dates or people. Cloudflare doesn't keep them or learn from them.</p>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}

function PricesSheet({ c, onClose, onSaved }: { c: AppConfig; onClose: () => void; onSaved: () => void }) {
  const [p, setP] = useState({ ...c.prices, days: [...c.prices.days] });
  const { busy, err, run } = useSave(onSaved);
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const toggle = (d: number) => setP({ ...p, days: p.days.includes(d) ? p.days.filter(x => x !== d) : [...p.days, d].sort() });
  return (
    <Sheet title="Prices" onClose={onClose} footer={footer(onClose, busy, JSON.stringify(p) !== JSON.stringify(c.prices), () => run(() => saveSetup({ prices: p })))}>
      <label class="field"><span>Your market</span>
        <select class="control" value={p.market} onChange={e => setP({ ...p, market: (e.target as HTMLSelectElement).value })}>
          {[...new Set([p.market, ...Object.keys(MARKETS)])].map(m => <option key={m} value={m}>{m}{MARKETS[m] ? `, ${MARKETS[m][0]}` : ''}</option>)}</select>
        <span class="hint">Where most of your shares are. Others work too.</span></label>
      <label class="field"><span>Fetch prices at</span>
        <select class="control" value={p.hour} onChange={e => setP({ ...p, hour: Number((e.target as HTMLSelectElement).value) })}>
          {hours.map(h => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select>
        <span class="hint">After the market closes, in {cityOf(c.timeZone)} time.</span></label>
      <div class="field"><span>On trading days</span>
        <div class="chips wrap">{DAY_NAMES.map((n, d) => <button type="button" key={n} class={`chip${p.days.includes(d) ? ' on' : ''}`} aria-pressed={p.days.includes(d)} onClick={() => toggle(d)}>{n}</button>)}</div>
      </div>
      <p class="hint">Gold, currencies and coins are fetched every day at the same time. Prices come from TradingView's public data, about 15 minutes late. What shops in {SHOP_SOURCE.where} pay for gold comes from <a href={SHOP_SOURCE.link} target="_blank" rel="noopener noreferrer">{SHOP_SOURCE.name}</a>.</p>
      {err && <p class="error-line" role="alert">{err}</p>}
    </Sheet>
  );
}
