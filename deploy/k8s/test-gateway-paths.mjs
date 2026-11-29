import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { parseAllDocuments, stringify } from 'yaml';
import { matchesGatewayPath } from './gateway-path.mjs';

test('Gateway path matching respects root, segment boundaries and exact paths', () => {
  const requests = ['/', '/admin/queue', '/admin/queue/', '/admin/queue/next', '/admin/queues', '/Admin/queue'];
  const matches = (type, value) => requests.filter((pathname) => matchesGatewayPath({ type, value }, pathname));
  assert.deepEqual(matches('PathPrefix', '/'), requests);
  assert.deepEqual(matches('PathPrefix', '/admin/queue'), requests.slice(1, 4));
  assert.deepEqual(matches('PathPrefix', '/admin/queue/'), requests.slice(1, 4));
  assert.deepEqual(matches('Exact', '/admin/queue'), ['/admin/queue']);
  assert.deepEqual(matches('Exact', '/admin/queue/'), ['/admin/queue/']);
  assert.deepEqual(matches('Exact', '/'), ['/']);
  assert.deepEqual(matches('RegularExpression', '^/admin/queue/[^/]+$'), ['/admin/queue/next']);
});

const root = fileURLToPath(new URL('./', import.meta.url));
const manifest = execFileSync('kubectl', ['kustomize', root], { encoding: 'utf8' });
const resources = parseAllDocuments(manifest).map((doc) => doc.toJSON());
const booking = resources.find(({ kind, metadata }) => kind === 'HTTPRoute' && metadata.name === 'booking-api');
booking.spec.rules[0].matches.push({ path: { type: 'PathPrefix', value: '/' } });
const withRootPrefix = resources.map((resource) => stringify(resource)).join('---\n');

for (const script of ['check-release.mjs', 'check-render.mjs']) {
  test(`${script} rejects a root prefix added to the rendered booking route`, () => {
    const run = (input) => spawnSync(process.execPath, [script], { cwd: root, input, encoding: 'utf8' });
    const unchanged = run(manifest);
    assert.ifError(unchanged.error);
    assert.equal(unchanged.status, 0, unchanged.stderr);

    const unexpected = run(withRootPrefix);
    assert.ifError(unexpected.error);
    assert.equal(unexpected.status, 1, 'The booking root prefix was accepted');
    assert.match(unexpected.stderr, /AssertionError.*(?:\/admin\/auth\/login|\/holiday\/events)/);
  });
}
