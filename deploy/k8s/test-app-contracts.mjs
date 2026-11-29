import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments, stringify } from 'yaml';

const roots = process.argv.slice(2);
assert.ok(roots.length === 0 || roots.length === 4,
  'Usage: node deploy/k8s/test-app-contracts.mjs [EVENTS_ROOT HOLIDAY_ROOT SUPPORT_ROOT CROWD_ROOT]');
const repo = fileURLToPath(new URL('../../', import.meta.url));
const [events, holiday, support, crowd] = roots.length ? roots.map((root) => resolve(root)) : Array(4).fill(repo);
const manifest = execFileSync('kubectl', ['kustomize', fileURLToPath(new URL('./', import.meta.url))],
  { encoding: 'utf8' });
const checker = fileURLToPath(new URL('check-app-contracts.mjs', import.meta.url));
const appPath = 'support/src/tourist_support/app.py';
const original = readFileSync(join(support, appPath), 'utf8');
const failures = [];

function check(name, yaml, supportRoot, expectedError) {
  const result = spawnSync(process.execPath, [checker, events, holiday, supportRoot, crowd],
    { input: yaml, encoding: 'utf8' });
  assert.ifError(result.error);
  try {
    assert.equal(result.status, expectedError ? 1 : 0, result.stderr || result.stdout);
    if (expectedError) assert.match(result.stderr, expectedError);
    console.log(`${name}: ${expectedError ? 'rejected' : 'accepted'}`);
  } catch (error) {
    failures.push(name);
    console.error(`${name}: ${error.message}`);
  }
}

function replace(source, before, after) {
  assert.equal(source.split(before).length, 2, `Expected one source fragment: ${before}`);
  return source.replace(before, after);
}

check('unchanged', manifest, support);
for (const [name, mutate, expectedError] of [
  ['wrong-probe-path', (c) => { c.readinessProbe.httpGet.path = '/health'; }, /HTTP GET \/ready/],
  ['wrong-probe-scheme', (c) => { c.readinessProbe.httpGet.scheme = 'HTTPS'; }, /must use HTTP/],
  ['wrong-probe-timeout', (c) => { c.readinessProbe.timeoutSeconds = 2; }, /three seconds/],
  ['wrong-request-pool', (c) => { c.env.find(({ name }) => name === 'SUPPORT_DB_POOL_MAX').value = '5'; },
    /four DB connections/],
]) {
  const resources = parseAllDocuments(manifest).map((doc) => doc.toJSON());
  const deployment = resources.find(({ kind, metadata }) => kind === 'Deployment' && metadata.name === 'support');
  mutate(deployment.spec.template.spec.containers[0]);
  check(name, resources.map((resource) => stringify(resource)).join('---\n'), support, expectedError);
}

const mutated = mkdtempSync(join(tmpdir(), 'tourist-app-contracts-'));
try {
  for (const path of ['support/README.md', 'support/src/tourist_support/storage.py', 'frontend/src/service/support/api.ts']) {
    mkdirSync(dirname(join(mutated, path)), { recursive: true });
    copyFileSync(join(support, path), join(mutated, path));
  }
  for (const [name, changed, expectedError] of [
    ['wrong-readiness-pool-size', replace(original, 'max_size=1, command_timeout', 'max_size=2, command_timeout'),
      /one DB connection/],
    ['wrong-command-budget', replace(original, 'READY_DB_BUDGET = 1.9', 'READY_DB_BUDGET = 2.1'),
      /at most two seconds/],
    ['request-pool-in-readiness-runtime', replace(original, 'readiness_pool=readiness_pool', 'readiness_pool=store.pool'),
      /dedicated readiness pool/],
    ['shadowed-command-budget', replace(original, '    async with (',
      '    READY_DB_BUDGET = 2.1\n    async with ('), /command_timeout/],
    ['dynamic-command-budget', replace(original, 'READY_DB_BUDGET = 1.9',
      'READY_DB_BUDGET = float(os.getenv("READY_DB_BUDGET", "1.9"))'), /command_timeout/],
    ['wrong-handler-acquire', replace(original, 'await pool.acquire(', 'await request.app.state.pool.acquire('),
      /readiness handler/],
    ['renamed-annotated-budget', replace(replace(original.replaceAll('READY_DB_BUDGET', 'REQUEST_BUDGET'),
      'REQUEST_BUDGET = 1.9', 'REQUEST_BUDGET: float = 1.95'),
      'max_size=1, command_timeout', 'max_size = 1,\n                            command_timeout')],
  ]) {
    writeFileSync(join(mutated, appPath), changed);
    check(name, manifest, mutated, expectedError);
  }
} finally {
  rmSync(mutated, { recursive: true, force: true });
}
assert.deepEqual(failures, [], 'App contract regressions');
