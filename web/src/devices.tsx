// Settings → Signed-in devices: who can open your Millim, signing one of them out, and what to do when a phone is lost.
import { useState } from 'preact/hooks';
import { KeyRound, Laptop, Smartphone } from 'lucide-preact';
import { api, ownToken } from './api.ts';
import type { Device, Devices } from '../../src/devices.ts';
import { when } from './format.ts';
import { ask, ErrorLine, Sheet, SkeletonRows, Tile, toast, useApi } from './ui.tsx';

const isPhone = (d: Device) => /iPhone|iPad|Android/.test(d.name ?? '');
const used = (at?: string) => (at ? `Last used ${when(at)}` : '');

export function DevicesSheet({ onClose, onPhone }: { onClose: () => void; /** set up the iPhone shortcut again */ onPhone: () => void }) {
  const { data, error, reload } = useApi<Devices>('devices');
  const [busy, setBusy] = useState(false), [alone, setAlone] = useState(false);
  const run = async (f: () => Promise<unknown>, done: () => void) => { setBusy(true); try { await f(); done(); } catch (e) { toast(String((e as Error).message)); } setBusy(false); reload(); };
  const signOut = async (d: Device) => {
    const name = d.name ?? 'this device';
    if (await ask({ title: `Sign out ${name}?`, yes: 'Sign out', danger: true, text: isPhone(d) ? "Millim on it asks to sign in again. If you lost this phone, use “Lost a phone?” instead: that also stops its widget and its shortcut." : "It can't open your Millim until someone signs in on it again." }))
      await run(() => api(`devices?id=${d.id}`, { method: 'DELETE' }), () => toast('Signed out'));
  };
  const stopShared = async () => {
    if (await ask({ title: 'Stop the widget and the shortcut?', yes: 'Stop them', danger: true, text: 'They share one token, and your own scripts may use it too. It stops working for all of them. To have one again, give API_TOKEN a new value in Cloudflare.' }))
      await run(() => api('devices?id=shared', { method: 'DELETE' }), () => toast('They no longer work'));
  };
  const lost = async () => {
    if (await ask({ title: 'Sign out everything else?', yes: 'Sign out everything else', danger: true, text: 'Every other device, every widget and the iPhone shortcut stop working. Only this device stays signed in. Nothing of your data is deleted.' }))
      // a token of its own first, and a new one: the lost phone's widget may have been given this device's
      await run(async () => { await ownToken(true); await api('devices/lost', { body: {} }); }, () => setAlone(true));
  };

  if (alone) return (
    <Sheet title="Signed-in devices" onClose={onClose} footer={<button class="btn primary full" onClick={onPhone}>Set up the shortcut</button>}>
      <p class="intro">Only this device can open your Millim now.</p>
      <p>Bank messages don't arrive until the shortcut is set up again. The old one no longer works, also if your new iPhone brings it back.</p>
      {data && !data.password && <p>This device is now the only way in. So that you can sign in on another one, add a secret called SETUP_PASSWORD to your Millim in Cloudflare.</p>}
    </Sheet>
  );
  return (
    <Sheet title="Signed-in devices" onClose={onClose} footer={data && <button class="btn full ghost danger" disabled={busy} onClick={lost}>Lost a phone?</button>}>
      <p class="intro">Everything that can open your Millim.</p>
      {error && <ErrorLine error={error} retry={reload} />}
      {!data ? !error && <SkeletonRows n={2} /> : (
        <ul class="rows device-list" aria-busy={busy}>
          {data.devices.map(d => <li class="tx static" key={d.id}>
            <Tile category="">{isPhone(d) ? <Smartphone size={18} aria-hidden="true" /> : <Laptop size={18} aria-hidden="true" />}</Tile>
            <span class="tx-main"><span class="name">{d.name ?? 'A device'}</span><span class="sub">{d.here ? 'This device' : used(d.seen) || `Signed in ${when(d.at)}`}</span></span>
            {!d.here && <button class="btn sm" disabled={busy} aria-label={`Sign out ${d.name ?? 'this device'}`} onClick={() => signOut(d)}>Sign out</button>}
          </li>)}
          {data.shared && <li class="tx static">
            <Tile category=""><KeyRound size={18} aria-hidden="true" /></Tile>
            <span class="tx-main"><span class="name">Widget and shortcut</span><span class="sub">{data.shared.here ? 'This device uses their token' : used(data.shared.seen) || 'Not used lately'}</span></span>
            {!data.shared.here && <button class="btn sm" disabled={busy} aria-label="Stop the widget and shortcut" onClick={stopShared}>Stop</button>}
          </li>}
        </ul>)}
    </Sheet>
  );
}
