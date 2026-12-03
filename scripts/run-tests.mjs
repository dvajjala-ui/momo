// Runs every disposable unit and integration test in tests/, in order, and stops
// at the first failure. Excludes the hosted-*-probe.mjs scripts, which hit live
// infrastructure and need real credentials (they are run deliberately, not in CI).
// Each test script exits non-zero on failure, matching the manual sequence in README.
import {readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const dir = fileURLToPath(new URL('../tests/', import.meta.url));
const files = readdirSync(dir)
  .filter(f => f.endsWith('.integration.mjs') || f.endsWith('.test.mjs'))
  .sort();

if (files.length === 0) {
  console.error('No test files found in tests/.');
  process.exit(1);
}

for (const file of files) {
  process.stdout.write(`\n=== ${file} ===\n`);
  const result = spawnSync(process.execPath, [dir + file], {stdio: 'inherit'});
  if (result.status !== 0) {
    console.error(`\nFAIL ${file} (exit ${result.status ?? 'signal ' + result.signal}).`);
    process.exit(1);
  }
}
console.log(`\nAll ${files.length} test files passed.`);
