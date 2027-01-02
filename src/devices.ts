// The devices signed in to this Millim: what to call them.

/**
 * "iPhone" (the Home Screen app, which names no browser), "Safari on iPhone", "Chrome on Windows". It's what the browser says
 * about itself, so it's only for showing. Nothing for a widget or a shortcut: they use their phone's sign-in.
 */
export function deviceName(agent: string): string | undefined {
  const is = (list: [RegExp, string][]) => list.find(([r]) => r.test(agent))?.[1];
  const what = is([[/iPhone|iPod/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/CrOS/, 'Chromebook'], [/Macintosh/, 'Mac'], [/Linux|X11/, 'Linux']]);
  const browser = is([[/Edg(e|A|iOS)?\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/SamsungBrowser\//, 'Samsung Internet'], [/Firefox\/|FxiOS\//, 'Firefox'], [/Chrome\/|CriOS\//, 'Chrome'], [/Version\/.*Safari\//, 'Safari']]);
  return what && (browser ? `${browser} on ${what}` : what);
}

/** One line of Settings → Signed-in devices. Times are local, "YYYY-MM-DDTHH:MM". */
export interface Device { id: string; name?: string; at: string; seen?: string; here?: true }
/** `shared`: the token in the Worker's settings (API_TOKEN), while there is one that works. `password`: there's a setup password to sign in with. */
export interface Devices { devices: Device[]; shared: { seen?: string; here?: true } | null; password: boolean }
