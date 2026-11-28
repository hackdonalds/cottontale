// Every end-to-end suite, one after another (each starts its own servers and browser).
//   npm run build && npm run e2e            all of them
//   npm run e2e -- shell fog                only these
// A suite is a script `scripts/e2e-<name>.mjs`; `e2e-lib.mjs` is what they share.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

const all = readdirSync(new URL('.', import.meta.url)).map((f) => /^e2e-(\w+)\.mjs$/.exec(f)?.[1]).filter((n) => n && n !== 'lib').sort();
const want = process.argv.slice(2), suites = want.length ? want : all;
const unknown = suites.filter((n) => !all.includes(n));
if (unknown.length) { console.error(`No such suite: ${unknown.join(', ')}. There are: ${all.join(', ')}`); process.exit(2); }
const failed = [];
for (const name of suites) {
  console.log(`\n=== ${name} ===`);
  if (spawnSync('node', [`scripts/e2e-${name}.mjs`], { stdio: 'inherit' }).status !== 0) failed.push(name);
}
console.log(failed.length ? `\nFAILED: ${failed.join(', ')}` : `\nall ${suites.length} suites good`);
process.exit(failed.length ? 1 : 0);
