// The real Worker, inside Node: worker/index.ts on an in-memory database, with a clock that can be set. No network, no Cloudflare.
// Used by the tests and by scripts/bench.ts. It behaves like D1 where that matters here: placeholders, batches that are all or
// nothing, and D1's limits (100 values in a query, 2 MB in a value, 100 KB of SQL).
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const RealDate = Date;
let shift = 0;
class ShiftedDate extends RealDate {
  constructor(...a: unknown[]) { if (a.length) super(...(a as [number])); else super(RealDate.now() + shift); }
  static override now() { return RealDate.now() + shift; }
}
/** From here on it's this moment (an ISO time with its zone, e.g. 2026-07-05T10:00:00Z), and time runs from there. No argument: the real time. */
export function setClock(at?: string) { shift = at ? RealDate.parse(at) - RealDate.now() : 0; globalThis.Date = (at ? ShiftedDate : RealDate) as DateConstructor; }

type Before = (sql: string) => unknown;
class Statement {
  db: DatabaseSync; sql: string; values: unknown[]; before: Before;
  constructor(db: DatabaseSync, before: Before, sql: string, values: unknown[] = []) { this.db = db; this.before = before; this.sql = sql; this.values = values; }
  bind(...values: unknown[]) { return new Statement(this.db, this.before, this.sql, values); }
  #run() {
    if (this.sql.length > 100_000) throw new Error('D1_ERROR: statement too long');
    if (this.values.length > 100) throw new Error('D1_ERROR: too many SQL variables');
    let n = 0;
    const named = {} as Record<string, SQLInputValue>, sql = this.sql.replace(/'(?:[^']|'')*'|\?(\d*)/g, (m, d) => { if (m[0] === "'") return m; const i = d ? +d : ++n; n = Math.max(n, i); return `:p${i}`; });
    if (this.values.length !== n) throw new Error(`D1_ERROR: Wrong number of parameter bindings for SQL query (${this.values.length} for ${n}).`);
    this.values.forEach((v, i) => {
      if (v === undefined) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
      if (typeof v === 'string' && v.length > 1e6 / 2 && Buffer.byteLength(v) > 2_000_000) throw new Error('D1_ERROR: string or blob too big: SQLITE_TOOBIG');
      named[`p${i + 1}`] = typeof v === 'boolean' ? Number(v) : v as SQLInputValue;
    });
    const s = this.db.prepare(sql);
    const before = Number((this.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n), results = (n ? s.all(named) : s.all()).map(r => ({ ...r }));
    return { success: true, results, meta: { changes: Number((this.db.prepare('SELECT total_changes() AS n').get() as { n: number }).n) - before } };
  }
  async all() { await this.before(this.sql); return this.#run(); }
  async run() { return this.all(); }
  async first(column?: string) { const r = (await this.all()).results[0] as Record<string, unknown> | undefined; return r === undefined ? null : column ? r[column] : r; }
  now() { return this.#run(); }
}

export interface Server {
  db: DatabaseSync; token: string;
  /** The answer as JSON. `token: ''` asks as a stranger. */
  call(method: string, path: string, body?: unknown, o?: { token?: string }): Promise<{ status: number; j: any; ms: number }>;
  fetch(req: Request): Promise<Response>;
  sql(query: string, ...values: SQLInputValue[]): Record<string, any>[];
  cron(): Promise<void>;
  /** Runs before each query of the Worker (a batch is one): wait in it to let another request go first, or throw as D1 does when it's away. */
  before?: Before;
}
/**
 * `root`: which copy of the code to run (default: this one). `file`: a database export (wrangler d1 export) to start from.
 * Signing in: the token is 'bench'; `password` also sets SETUP_PASSWORD. `net`: what the Worker's own requests get (default: no connection).
 * `ai`: the AI that sorts places (default: none).
 */
export async function startServer(o: { root?: string; file?: string; password?: string; net?: typeof fetch; ai?: { run(model: string, input: object): Promise<unknown> } } = {}): Promise<Server> {
  const root = resolve(o.root ?? join(import.meta.dirname, '..')), db = new DatabaseSync(':memory:'), pub = join(root, 'public');
  if (o.file) db.exec(readFileSync(o.file, 'utf8'));
  else for (const f of readdirSync(join(root, 'migrations')).sort()) db.exec(readFileSync(join(root, 'migrations', f), 'utf8'));
  // a real database's ways in don't come along
  db.exec("DELETE FROM kv WHERE key IN ('auth', 'phone', 'deployHook') OR key LIKE 'pair:%' OR key LIKE 'cache:%'");
  const before: Before = sql => me.before?.(sql);
  const DB = {
    prepare: (sql: string) => new Statement(db, before, sql),
    async batch(list: Statement[]) {
      await before(list.map(s => s.sql).join(';\n'));
      db.exec('BEGIN');
      try { const r = list.map(s => s.now()); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
  };
  const TYPES: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', webmanifest: 'application/manifest+json', png: 'image/png', svg: 'image/svg+xml' };
  // public/_headers, for the one rule it has (every file)
  const extra = existsSync(join(pub, '_headers')) ? Object.fromEntries([...readFileSync(join(pub, '_headers'), 'utf8').matchAll(/^ {2}([\w-]+): (.*)$/gm)].map(m => [m[1].toLowerCase(), m[2]])) : {};
  const ASSETS = { async fetch(r: Request) {
    const p = decodeURIComponent(new URL(r.url).pathname), f = resolve(pub, `.${p.endsWith('/') ? `${p}index.html` : p}`);
    if (!f.startsWith(pub + sep) || f.endsWith('_headers') || !existsSync(f) || !statSync(f).isFile()) return new Response('Not found', { status: 404 });
    return new Response(readFileSync(f), { headers: { 'content-type': TYPES[f.split('.').at(-1)!] ?? 'application/octet-stream', 'cache-control': 'no-store', ...extra } });
  } };
  const env = { DB, ASSETS, API_TOKEN: 'bench', ...(o.ai ? { AI: o.ai } : {}), ...(o.password ? { SETUP_PASSWORD: o.password } : {}) };
  const worker = (await import(pathToFileURL(join(root, 'worker/index.ts')).href)).default as { fetch(r: Request, e: unknown): Promise<Response>; scheduled(e: unknown, v: unknown, c: unknown): Promise<void> };
  const inside = async <T,>(f: () => Promise<T>): Promise<T> => { const real = globalThis.fetch; globalThis.fetch = o.net ?? (async () => { throw new TypeError('fetch failed: no network here'); }); try { return await f(); } finally { globalThis.fetch = real; } };
  const serve = (r: Request) => (new URL(r.url).pathname.match(/^\/(api\/|widget\.js$)/) ? inside(() => worker.fetch(r, env)) : ASSETS.fetch(r));
  const me: Server = {
    db, token: 'bench', fetch: serve,
    async call(method, path, body, { token = 'bench' } = {}) {
      const t = performance.now();
      const r = await serve(new Request(`http://millim.test/api/${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) }));
      const text = await r.text(); let j: any = text; try { j = JSON.parse(text); } catch { /* not JSON */ }
      return { status: r.status, j, ms: performance.now() - t };
    },
    sql: (query, ...values) => db.prepare(query).all(...values).map(r => ({ ...r })),
    async cron() { const todo: Promise<unknown>[] = []; await inside(async () => { await worker.scheduled({}, env, { waitUntil: (p: Promise<unknown>) => todo.push(p), passThroughOnException() {} }); await Promise.all(todo); }); },
  };
  return me;
}
