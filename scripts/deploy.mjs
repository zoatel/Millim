// npm run deploy. On your own computer it builds and deploys the files here.
// In Cloudflare's build of someone's copy it first looks for a newer Millim, and deploys that one instead, pointed at their
// own Worker and database. Their copy on GitHub isn't changed; it only says which Worker and database are theirs.
//   MILLIM_UPDATE=off   (a build variable) for people who change the code themselves: always deploys their own files
// Copies made before this file existed run it with `curl … | node --input-type=module` (see README, "Updating"), so it uses
// nothing but Node, git and npm, and never its own location.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SOURCE = process.env.MILLIM_SOURCE || 'https://github.com/zoatel/Millim.git';
const here = process.cwd();
const stop = words => { console.error(`\n✗ ${words}\n  Your Millim keeps running as it was.`); process.exit(1); };
const start = (cwd, line, env = {}) => { const [cmd, ...args] = line.split(' '); console.log(`> ${line}`); execFileSync(cmd, args, { cwd, stdio: 'inherit', env: { ...process.env, ...env } }); };
const run = (...a) => { try { start(...a); } catch { stop(`"${a[1]}" didn't work. The reason is above.`); } };

/** JSON with comments and trailing commas, as wrangler.jsonc allows. */
const readJsonc = file => JSON.parse(readFileSync(file, 'utf8')
  .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, text) => text ?? '')
  .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, text) => text ?? ''));
const versionIn = dir => { try { return Number(JSON.parse(readFileSync(join(dir, 'public/version.json'), 'utf8')).changes[0].version) || 0; } catch { return 0; } };

/** The newest settings file, with what belongs to this person: the Worker's name and address, and the database. */
function settingsFor(mine, latest) {
  const out = { ...latest };
  for (const k of ['name', 'account_id', 'routes', 'route', 'workers_dev', 'preview_urls', 'vars']) if (k in mine) out[k] = mine[k];
  const db = mine.d1_databases?.find(d => d.binding === 'DB');
  if (!mine.name || !db?.database_id || /^[0-]*$|YOUR/.test(db.database_id)) stop("wrangler.jsonc doesn't say which database is yours (database_id), so the newer version wasn't deployed.");
  out.d1_databases = latest.d1_databases.map(d => (d.binding === 'DB' ? { ...d, database_name: db.database_name, database_id: db.database_id } : d));
  return out;
}

/** The newest Millim, in a folder of its own. */
function fetchLatest() {
  const dir = join(mkdtempSync(join(tmpdir(), 'millim-')), 'latest');
  for (let n = 1; ; n++) {
    try { start(tmpdir(), `git clone --quiet --depth 1 ${SOURCE} ${dir}`, { GIT_TERMINAL_PROMPT: '0' }); return dir; }
    // never fall back to the files here: they may be older than what's running
    catch { if (n === 3) stop("Couldn't get the newest Millim from GitHub. Try again in a few minutes."); }
  }
}

const inCloudflare = !!process.env.WORKERS_CI && process.env.MILLIM_UPDATE !== 'off' && !process.env.MILLIM_LATEST;
const latest = inCloudflare ? fetchLatest() : null;
if (latest && versionIn(latest) > versionIn(here)) {
  const file = ['wrangler.jsonc', 'wrangler.json'].map(f => join(here, f)).find(f => existsSync(f)) ?? stop('There is no wrangler.jsonc here.');
  writeFileSync(join(latest, 'wrangler.jsonc'), JSON.stringify(settingsFor(readJsonc(file), readJsonc(join(latest, 'wrangler.jsonc'))), null, 2) + '\n');
  console.log(`Deploying Millim version ${versionIn(latest)}`);
  run(latest, 'npm ci --no-audit --no-fund');
  run(latest, 'npm run deploy', { MILLIM_LATEST: '1' });
} else {
  run(here, 'npm run build:web');
  run(here, 'npm run migrate');
  run(here, 'npx wrangler deploy');
}
