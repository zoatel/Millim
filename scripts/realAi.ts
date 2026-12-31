// The real AI (Cloudflare Workers AI) for a script on this computer, in the account wrangler is signed in to.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export interface Ai { run(model: string, input: object): Promise<unknown> }
/** `keep`: answers are kept in a temporary folder, so that asking the same again costs nothing. */
export async function realAi(keep = false): Promise<Ai> {
  if (keep) {
    const dir = join(tmpdir(), 'millim-ai-answers'); mkdirSync(dir, { recursive: true }); let ai: Promise<Ai> | undefined;
    return { async run(model, input) {
      const f = join(dir, `${createHash('sha256').update(model + JSON.stringify(input)).digest('hex').slice(0, 24)}.json`);
      if (existsSync(f)) { await new Promise(r => setTimeout(r, 1500 + Math.random() * 3000)); return JSON.parse(readFileSync(f, 'utf8')); }
      const o = await (await (ai ??= realAi())).run(model, input); writeFileSync(f, JSON.stringify(o)); return o;
    } };
  }
  const config = join(mkdtempSync(join(tmpdir(), 'millim-ai-')), 'wrangler.json');
  writeFileSync(config, JSON.stringify({ name: 'millim-ai-check', compatibility_date: '2026-11-01', ai: { binding: 'AI', remote: true } }));
  const { getPlatformProxy } = await import('wrangler');
  return (await getPlatformProxy<{ AI: Ai }>({ configPath: config, persist: false })).env.AI;
}
