// Is there a newer Millim, what's in it, and getting it: Cloudflare builds this person's copy again with the newest version
// (scripts/deploy.mjs), after one tap here. The first time, it needs a private link from Cloudflare.
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError } from './api.ts';
import { DEPLOY_HOOK, newSince, readChanges, versionOf, type Change } from '../../src/version.ts';
import { shortDate } from './format.ts';
import { ErrorLine, Sheet, useApi } from './ui.tsx';

const LATEST = 'https://raw.githubusercontent.com/zoatel/Millim/main/public/version.json';   // the public list; nothing is sent
const KEPT = 'millim.latest', GOING = 'millim.updating';
const DAY = 864e5, TOO_LONG = 15 * 60_000;
interface Going { to: number; at: number }
const read = <T,>(k: string): T | null => { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } };
const list = (url: string) => fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) }).then(r => (r.ok ? r.json() : null)).then(readChanges).catch((): Change[] => []);
/** This Millim's version. */
export const myVersion = async () => versionOf(await list('/version.json'));
const latest = async (): Promise<Change[]> => {
  const kept = read<{ at: number; list: unknown }>(KEPT);
  if (kept && Date.now() - kept.at < DAY) return readChanges({ changes: kept.list });
  const now = await list(LATEST);
  if (now.length) localStorage.setItem(KEPT, JSON.stringify({ at: Date.now(), list: now }));
  return now.length ? now : readChanges({ changes: kept?.list });
};

export interface Update { mine: Change[]; fresh: Change[]; going: Going | null; slow: boolean; started: (to: number) => void; giveUp: () => void }
/** What this Millim is, what's newer (looked up once a day), and whether an update is on its way. */
export function useUpdate(): Update | null {
  const [s, setS] = useState<{ mine: Change[]; fresh: Change[] } | null>(null);
  const [going, setGoing] = useState<Going | null>(() => read<Going>(GOING));
  const [slow, setSlow] = useState(false);
  const look = async () => { const [mine, all] = await Promise.all([list('/version.json'), latest()]); if (mine.length) setS({ mine, fresh: newSince(versionOf(mine), all) }); return versionOf(mine); };
  const giveUp = () => { localStorage.removeItem(GOING); setGoing(null); setSlow(false); };
  useEffect(() => { look(); }, []);
  useEffect(() => {
    if (!going) return;
    const check = async () => {
      if (await look() >= going.to) { localStorage.removeItem(GOING); sessionStorage.setItem('millim.say', 'Millim is updated'); location.reload(); }
      else setSlow(Date.now() - going.at > TOO_LONG);
    };
    check(); const t = setInterval(check, 6000);
    return () => clearInterval(t);
  }, [going]);
  const started = (to: number) => { const g = { to, at: Date.now() }; localStorage.setItem(GOING, JSON.stringify(g)); setSlow(false); setGoing(g); };
  return s && { ...s, going, slow, started, giveUp };
}

export function UpdateSheet({ u, onClose, onDownload }: { u: Update; onClose: () => void; onDownload: () => void }) {
  const link = useApi<{ ready: boolean }>('update');
  const [hook, setHook] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ready = link.data?.ready, good = DEPLOY_HOOK.test(hook.trim());
  const go = async () => {
    setBusy(true); setErr(null);
    try { await api('update', { body: ready ? {} : { hook } }); u.started(versionOf(u.fresh)); } catch (e) { setErr(String((e as Error).message)); if ((e as ApiError).status === 409) link.reload(); }
    setBusy(false);
  };
  const dashboard = <a class="btn full" href="https://dash.cloudflare.com/?to=/:account/workers-and-pages" target="_blank" rel="noreferrer">Open Cloudflare</a>;

  if (u.going) return (
    <Sheet title={u.slow ? "The update didn't arrive" : 'Updating Millim'} onClose={onClose} footer={u.slow ? <><span class="grow" /><button class="btn primary" onClick={u.giveUp}>Try again</button></> : undefined}>
      {u.slow ? <><p>Your Millim still works as before. In Cloudflare, your Millim's build history says what went wrong.</p>{dashboard}</>
        : <><span class="bar working" role="progressbar" aria-label="Updating"><i /></span><p>This takes a few minutes. You can close Millim and come back.</p></>}
    </Sheet>
  );
  if (!u.fresh.length) return (
    <Sheet title="You have the latest Millim" onClose={onClose}><p class="meta-line flush">From {shortDate(u.mine[0].date)}</p><News of={u.mine.slice(0, 1)} /></Sheet>
  );
  return (
    <Sheet title="A new version of Millim" onClose={onClose} footer={<><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button><button class="btn primary" disabled={busy || !link.data || (!ready && !good)} onClick={go}>{busy ? 'Starting…' : 'Update'}</button></>}>
      <News of={u.fresh} />
      {link.error && <ErrorLine error={link.error} retry={link.reload} />}
      {ready === false && <>
        <h3 class="sheet-h">Once, so Millim can update itself</h3>
        <ol class="steps count">
          <li>In Cloudflare, open Workers & Pages and choose your Millim.{dashboard}</li>
          <li>Go to Settings, Builds, Deploy Hooks. Name it <b>Update</b>, choose the branch <b>main</b>, and create it.</li>
          <li>Copy its link and paste it here.
            <input class="control" type="password" autocomplete="off" aria-label="Deploy hook link" placeholder="https://api.cloudflare.com/…" value={hook} onInput={e => { setHook((e.target as HTMLInputElement).value); setErr(null); }} />
            {hook.trim() && !good && <span class="error-line" role="alert">This isn't a deploy hook link.</span>}</li>
        </ol></>}
      {err && <p class="error-line" role="alert">{err}</p>}
      <p class="hint">Your data stays as it is. To be safe, <button class="link sm" onClick={onDownload}>download a copy</button> first.</p>
    </Sheet>
  );
}
const News = ({ of }: { of: Change[] }) => { const all = of.flatMap(c => c.what); return <ul class="news">{all.slice(0, 6).map(w => <li key={w}>{w}</li>)}{all.length > 6 && <li>And {all.length - 6} more</li>}</ul>; };
