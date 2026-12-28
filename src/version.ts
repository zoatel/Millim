// What's new, and whether there is a newer Millim than this one. `public/version.json` holds the list, newest first:
// each install serves its own, and the public repository has the latest.
export interface Change { version: number; date: string; what: string[] }

/** The list in a version file; nothing if it isn't one. It comes from the internet, so only plain, short text gets through. */
export function readChanges(j: unknown): Change[] {
  const list = (j as { changes?: unknown } | null)?.changes;
  if (!Array.isArray(list)) return [];
  return list.filter((c): c is Change => Number.isInteger(c?.version) && c.version > 0 && /^\d{4}-\d{2}-\d{2}$/.test(c.date) && Array.isArray(c.what))
    .map(c => ({ version: c.version, date: c.date, what: c.what.filter(w => typeof w === 'string').map(w => w.slice(0, 200)) }))
    .sort((a, b) => b.version - a.version);
}
export const versionOf = (list: Change[]) => list[0]?.version ?? 0;
/** What someone gets by updating: every change since their version. */
export const newSince = (version: number, latest: Change[]) => latest.filter(c => c.version > version);

/** Cloudflare's deploy hook: a private link that builds and deploys one Worker again. Nothing else is ever called. */
export const DEPLOY_HOOK = /^https:\/\/api\.cloudflare\.com\/client\/v4\/workers\/builds\/deploy_hooks\/[\w-]{8,100}$/;
