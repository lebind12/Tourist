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

test('Gateway path matching applies HTTPRoute v1 defaults independently', () => {
  assert.equal(matchesGatewayPath({ value: '/' }, '/admin/queue'), true);
  assert.equal(matchesGatewayPath({ value: '/admin/queue' }, '/admin/queues'), false);
  assert.equal(matchesGatewayPath({ type: 'PathPrefix' }, '/admin/queue'), true);
  assert.equal(matchesGatewayPath({}, '/admin/queue'), true);
  assert.equal(matchesGatewayPath(undefined, '/admin/queue'), true);
  assert.equal(matchesGatewayPath({ type: 'Exact' }, '/'), true);
  assert.equal(matchesGatewayPath({ type: 'Exact' }, '/admin/queue'), false);
});

const root = fileURLToPath(new URL('./', import.meta.url));
const manifest = execFileSync('kubectl', ['kustomize', root], { encoding: 'utf8' });

const rootMatches = [
  ['explicit root prefix', [{ path: { type: 'PathPrefix', value: '/' } }]],
  ['omitted type', [{ path: { value: '/' } }]],
  ['omitted value', [{ path: { type: 'PathPrefix' } }]],
  ['empty path', [{ path: {} }]],
  ['omitted path', [{}]],
  ['method-only match', [{ method: 'GET' }]],
  ['omitted matches', undefined],
  ['empty matches', []],
];

function withBookingRule(matches) {
  const resources = parseAllDocuments(manifest).map((doc) => doc.toJSON());
  const booking = resources.find(({ kind, metadata }) => kind === 'HTTPRoute' && metadata.name === 'booking-api');
  booking.spec.rules.push({ backendRefs: structuredClone(booking.spec.rules[0].backendRefs), matches });
  return resources.map((resource) => stringify(resource)).join('---\n');
}

for (const script of ['check-release.mjs', 'check-render.mjs']) {
  const run = (input) => spawnSync(process.execPath, [script], { cwd: root, input, encoding: 'utf8' });
  test(`${script} accepts the current render`, () => {
    const result = run(manifest);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
  });

  for (const [description, matches] of rootMatches) {
    test(`${script} rejects a booking rule with ${description}`, () => {
      const result = run(withBookingRule(matches));
      assert.ifError(result.error);
      assert.equal(result.status, 1, 'The booking root prefix was accepted');
      assert.match(result.stderr, /AssertionError.*(?:\/admin\/(?:auth\/login|support\/conversations)|\/holiday\/events)/);
    });
  }
}
