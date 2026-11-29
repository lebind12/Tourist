import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  ['numeric-probe-port', (c) => { c.readinessProbe.httpGet.port = 8000; }],
  ['wrong-probe-path', (c) => { c.readinessProbe.httpGet.path = '/health'; }, /HTTP GET \/ready/],
  ['wrong-probe-scheme', (c) => { c.readinessProbe.httpGet.scheme = 'HTTPS'; }, /must use HTTP/],
  ['wrong-probe-timeout', (c) => { c.readinessProbe.timeoutSeconds = 2; }, /three seconds/],
  ['wrong-numeric-probe-port', (c) => { c.readinessProbe.httpGet.port = 8001; }, /must resolve to port 8000/],
  ['unknown-probe-port-name', (c) => { c.readinessProbe.httpGet.port = 'missing'; }, /must resolve to port 8000/],
  ['quoted-numeric-probe-port', (c) => { c.readinessProbe.httpGet.port = '8000'; }, /must resolve to port 8000/],
  ['misdirected-named-probe-port', (c) => { c.ports.find(({ name }) => name === 'http').containerPort = 8001; },
    /must resolve to port 8000/],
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
  for (const path of ['support/README.md', 'frontend/src/service/support/api.ts']) {
    mkdirSync(dirname(join(mutated, path)), { recursive: true });
    copyFileSync(join(support, path), join(mutated, path));
  }
  for (const path of ['support/config', 'support/src']) {
    cpSync(join(support, path), join(mutated, path), { recursive: true });
  }
  const extraConnection = original.includes('asyncpg.create_pool(dsn, min_size=0, max_size=1)')
    ? replace(original, 'min_size=0, max_size=1', 'min_size=0, max_size=2')
    : replace(original, 'connection = await asyncpg.connect(dsn, timeout=READY_CONNECT_BUDGET)',
      'connection = await asyncpg.connect(dsn, timeout=READY_CONNECT_BUDGET)\n                    await asyncpg.connect(dsn)');
  const missingDeadline = replace(original,
    '            async with asyncio.timeout(READY_DB_BUDGET):\n                if check is not None and await check():\n                    return {"status": "ready"}',
    '            if check is not None and await check():\n                return {"status": "ready"}');
  const requestPool = replace(original, 'readiness_probe(dsn) as check_readiness',
    'readiness_probe_from_store(store) as check_readiness') + `

@asynccontextmanager
async def readiness_probe_from_store(store):
    async def check():
        await store.pool.execute("SELECT 1 FROM support.pending_lookup LIMIT 0")
        return True
    yield check
`;
  for (const [name, changed, expectedError] of [
    ['wrong-readiness-capacity', extraConnection, /one dedicated DB connection/],
    ['request-pool-in-readiness-runtime', requestPool, /request pool is saturated/],
    ['bypassed-request-pool', replace(original, 'Conversations(store.pool, rag)',
      'Conversations(await asyncpg.create_pool(dsn, max_size=1), rag)'), /wait for the saturated request pool/],
    ['missing-http-budget', missingDeadline, /within two seconds/],
    ['wrong-http-budget', replace(original, 'READY_DB_BUDGET = 1.9', 'READY_DB_BUDGET = 2.01'),
      /within two seconds/],
    ['zero-http-budget', replace(original, 'READY_DB_BUDGET = 1.9', 'READY_DB_BUDGET = 0'),
      /must share one DB query|request pool is saturated/],
    ['shadowed-http-budget', replace(original, '        check = get_runtime(request).check_readiness',
      '        READY_DB_BUDGET = 2.1\n        check = get_runtime(request).check_readiness'), /within two seconds/],
    ['dynamic-http-budget', replace(original, 'READY_DB_BUDGET = 1.9',
      'READY_DB_BUDGET = float(os.getenv("READY_DB_BUDGET", "2.1"))'), /within two seconds/],
    ['wrong-handler-callback', replace(original, 'check = get_runtime(request).check_readiness', 'check = None'),
      /request pool is saturated/],
    ['unshared-query', replace(original, '        if flight is None or flight.done():', '        if True:'),
      /must share one DB query/],
    ['cancelled-shared-query', replace(original, 'return await asyncio.shield(flight)', 'return await flight'),
      /must share one DB query/],
    ['renamed-annotated-budget', replace(replace(original.replaceAll('READY_DB_BUDGET', 'REQUEST_BUDGET'),
      'REQUEST_BUDGET = 1.9', 'REQUEST_BUDGET: float = 1.95'),
      'asyncio.timeout(REQUEST_BUDGET)', 'asyncio.timeout(\n                REQUEST_BUDGET\n            )')],
    ['computed-two-second-budget', replace(original, 'READY_DB_BUDGET = 1.9', 'READY_DB_BUDGET = 1 + 1')],
  ]) {
    writeFileSync(join(mutated, appPath), changed);
    check(name, manifest, mutated, expectedError);
  }
} finally {
  rmSync(mutated, { recursive: true, force: true });
}
assert.deepEqual(failures, [], 'App contract regressions');
