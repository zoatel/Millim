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
/** A step that must work. `tries`: for the ones that use the network and are safe to do again. */
const run = (cwd, line, { tries = 1, env } = {}) => {
  for (let n = 1; ; n++) try { return start(cwd, line, env); } catch {
    if (n >= tries) stop(`"${line}" didn't work. The reason is above.`);
    wait(n);
  }
};
const wait = n => { console.log('Trying again in a moment.'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, n * (Number(process.env.MILLIM_WAIT) || 5000)); };

/** JSON with comments and trailing commas, as wrangler.jsonc allows. */
const readJsonc = file => JSON.parse(readFileSync(file, 'utf8')
  .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, text) => text ?? '')
  .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, text) => text ?? ''));
const versionIn = dir => { try { return Number(JSON.parse(readFileSync(join(dir, 'public/version.json'), 'utf8')).changes[0].version) || 0; } catch { return 0; } };

/** This person's settings file: the one wrangler itself would choose, so that it's never another Worker's. */
function settingsHere() {
  const file = ['wrangler.json', 'wrangler.jsonc'].map(f => join(here, f)).find(f => existsSync(f)) ?? stop('There is no wrangler.jsonc here, so the newer version wasn\'t deployed.');
  try { return readJsonc(file); } catch (e) { return stop(`Your ${file.split(/[\\/]/).at(-1)} can't be read (${e.message}), so the newer version wasn't deployed.`); }
}
/** The newest settings file, with what belongs to this person: the Worker's name and address, and the database. */
function settingsFor(mine, latest) {
  const out = { ...latest };
  for (const k of ['name', 'account_id', 'routes', 'route', 'workers_dev', 'preview_urls']) if (k in mine) out[k] = mine[k];
  if (mine.vars) out.vars = { ...latest.vars, ...mine.vars };
  if (mine.triggers?.crons?.length === 0) out.triggers = mine.triggers;   // turned off on purpose: a free account has five in all
  const db = mine.d1_databases?.find(d => d.binding === 'DB');
  if (!mine.name || !db?.database_id || /^[0-]*$|YOUR/.test(db.database_id)) stop("wrangler.jsonc doesn't say which database is yours (database_id), so the newer version wasn't deployed.");
  out.d1_databases = latest.d1_databases.map(d => (d.binding === 'DB' ? { ...db, migrations_dir: d.migrations_dir } : d));
  return out;
}

/** The newest Millim, in a folder of its own. */
function fetchLatest() {
  for (let n = 1; ; n++) {
    const dir = join(mkdtempSync(join(tmpdir(), 'millim-')), 'latest');
    try { start(tmpdir(), `git clone --quiet --depth 1 ${SOURCE} ${dir}`, { GIT_TERMINAL_PROMPT: '0' }); if (versionIn(dir)) return dir; } catch { /* the reason is above */ }
    // never fall back to the files here: they may be older than what's running
    if (n === 3) stop("Couldn't get the newest Millim from GitHub. Try again in a few minutes.");
    wait(n);
  }
}

const inCloudflare = !!process.env.WORKERS_CI && process.env.MILLIM_UPDATE !== 'off' && !process.env.MILLIM_LATEST;
const latest = inCloudflare ? fetchLatest() : null;
if (latest && versionIn(latest) > versionIn(here)) {
  writeFileSync(join(latest, 'wrangler.jsonc'), JSON.stringify(settingsFor(settingsHere(), readJsonc(join(latest, 'wrangler.jsonc'))), null, 2) + '\n');
  console.log(`Deploying Millim version ${versionIn(latest)}`);
  run(latest, 'npm ci --include=dev --no-audit --no-fund', { tries: 3 });   // the tools too, also where NODE_ENV says production
  run(latest, 'npm run deploy', { env: { MILLIM_LATEST: '1' } });
} else {
  // in this order: files that can't be built change nothing. A migration may only add to the database, because the version
  // that's running goes on using it until the new one is there, or for good if the last step fails.
  run(here, 'npm run build:web');
  run(here, 'npm run migrate', { tries: 3 });
  // variables set in Cloudflare itself (a password, say) stay
  const last = 'npx wrangler deploy --keep-vars', file = join(here, 'wrangler.jsonc'), settings = process.env.WORKERS_CI && existsSync(file) ? readJsonc(file) : {};
  if (settings.ai) {
    // the AI only sorts places: an account or a build that isn't allowed to use it still gets everything else
    try { try { start(here, last); } catch { wait(1); start(here, last); } } catch {
      console.log("Cloudflare didn't take it with the AI, so this goes without. New places are then sorted by the words in their names.");
      const { ai: _, ...rest } = settings; writeFileSync(file, JSON.stringify(rest, null, 2) + '\n');
      run(here, last, { tries: 3 });
    }
  } else run(here, last, { tries: 3 });
}
