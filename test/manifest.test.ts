import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (f: string) => readFileSync(fileURLToPath(import.meta.url).replace('test/manifest.test.ts', `public/${f}`), 'utf8');
test('the Home Screen manifest for signing in is the normal one, without a start address', () => {
  const { start_url, ...normal } = JSON.parse(read('manifest.webmanifest')), { scope, ...here } = JSON.parse(read('manifest-here.webmanifest'));
  assert.equal(start_url, '/'); assert.equal(scope, '/');
  assert.deepEqual(here, normal);   // a start address here would drop the sign-in code from the Home Screen app
  const html = read('index.html');
  assert.ok(html.indexOf('manifest-here.webmanifest') > html.indexOf('rel="manifest"') && html.indexOf('manifest-here.webmanifest') < html.indexOf('/app.js'));
});
