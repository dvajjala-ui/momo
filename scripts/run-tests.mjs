// Runs every disposable unit and integration test in tests/, in order, and stops
// at the first failure. Each test script exits non-zero on failure.
//
// Excluded:
//  - hosted-*-probe.mjs: hit live infrastructure and need real credentials.
//  - EXTERNAL_SERVER_TESTS below: run against two already-running Next servers
//    (ports 4319/4320) backed by durable storage, not a self-contained Worker.
//    They are deployment-integration checks, run deliberately against a prepared
//    environment (set MOMO_TEST_ORIGIN / MOMO_TEST_SECOND_ORIGIN), not in CI.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Requires external running servers + durable storage; cannot run standalone.
const EXTERNAL_SERVER_TESTS = new Set(['vercel-storage.integration.mjs']);

const dir = fileURLToPath(new URL('../tests/', import.meta.url));
const files = readdirSync(dir)
  .filter(
    (f) =>
      (f.endsWith('.integration.mjs') || f.endsWith('.test.mjs')) && !EXTERNAL_SERVER_TESTS.has(f),
  )
  .sort();

if (files.length === 0) {
  console.error('No test files found in tests/.');
  process.exit(1);
}

for (const file of files) {
  process.stdout.write(`\n=== ${file} ===\n`);
  const result = spawnSync(process.execPath, [dir + file], { stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`\nFAIL ${file} (exit ${result.status ?? 'signal ' + result.signal}).`);
    process.exit(1);
  }
}
console.log(`\nAll ${files.length} test files passed.`);
