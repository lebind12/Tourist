import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';

const [, , supportRoot] = process.argv;
assert.ok(supportRoot, 'Pass the T10 source root.');
const resources = parseAllDocuments(readFileSync(0, 'utf8')).map((doc) => doc.toJSON());
const read = (root, path) => readFileSync(resolve(root, path), 'utf8');
const get = (kind, name) => {
  const resource = resources.find((doc) => doc.kind === kind && doc.metadata.name === name);
  assert.ok(resource, `${kind}/${name}`);
  return resource;
};
const env = (name) => Object.fromEntries(get('Deployment', name).spec.template.spec.containers[0].env
  .map(({ name: key, ...settings }) => [key, settings]));
const secret = (name, key) => ({ valueFrom: { secretKeyRef: { name, key } } });

const support = env('support');
const supportSource = read(supportRoot, 'support/src/tourist_support/app.py');
for (const name of ['SUPPORT_DATABASE_URL', 'SUPPORT_SOCKET_ORIGINS']) {
  assert.ok(supportSource.includes(name), name);
  assert.deepEqual(support[name], secret('support-runtime', name), name);
}
assert.match(supportSource, /SUPPORT_BOOKING_URL/);
assert.equal(support.SUPPORT_BOOKING_URL.value, 'http://booking-app:8080');
assert.equal(support.SUPPORT_DB_POOL_MAX?.value, '4', 'Support request pool must allow four DB connections');

const supportContainer = get('Deployment', 'support').spec.template.spec.containers[0];
const { httpGet, timeoutSeconds } = supportContainer.readinessProbe ?? {};
assert.equal(httpGet?.path, '/ready', 'Support readiness probe must use HTTP GET /ready');
assert.equal(httpGet.scheme ?? 'HTTP', 'HTTP', 'Support readiness probe must use HTTP');
assert.equal(timeoutSeconds, 3, 'Support readiness probe timeout must be three seconds');
const probePort = typeof httpGet.port === 'string'
  ? supportContainer.ports?.find(({ name }) => name === httpGet.port)?.containerPort
  : httpGet.port;
assert.equal(probePort, 8000, 'Support readiness probe must resolve to port 8000');
const readiness = spawnSync(process.env.TOURIST_SUPPORT_PYTHON || 'python3', [
  '-EB', fileURLToPath(new URL('../check-support-readiness.py', import.meta.url)),
  supportRoot, support.SUPPORT_DB_POOL_MAX.value,
], { encoding: 'utf8', timeout: 15_000 });
assert.ifError(readiness.error);
assert.equal(readiness.status, 0, readiness.stderr || readiness.stdout);
assert.equal(supportContainer.livenessProbe.httpGet.path, '/health');
assert.equal(supportContainer.envFrom, undefined);
assert.equal(support.SUPPORT_MIGRATION_DATABASE_URL, undefined);

const supportContract = read(supportRoot, 'support/README.md');
assert.match(supportContract, /^## 배포 계약$/m);
const jobs = new Map();
for (const [name, variable, dbSecret, command] of [
  ['support-migrate', 'SUPPORT_MIGRATION_DATABASE_URL', 'support-migrator',
    ['python', '-m', 'tourist_support.migrate']],
  ['support-regulations', 'SUPPORT_DATABASE_URL', 'support-runtime',
    ['python', '-m', 'tourist_support.regulation_cli', 'load']],
]) {
  const job = parse(readFileSync(new URL(`../jobs/${name}.yaml`, import.meta.url), 'utf8'));
  assert.ok(supportContract.includes(command.join(' ')), name);
  assert.ok(supportContract.includes(variable), name);
  jobs.set(name, job);
  const [container] = job.spec.template.spec.containers;
  assert.deepEqual(container.command, command);
  assert.deepEqual(container.env[0], { name: variable, ...secret(dbSecret, variable) });
  assert.ok(!resources.some(({ kind, metadata }) => kind === 'Job' && metadata.name === name));
}

const supportVertexPath = '/run/keys/vertex/service-account.json';
for (const { spec: { template: { spec: pod } } } of [jobs.get('support-regulations'), get('Deployment', 'support')]) {
  const [container] = pod.containers;
  assert.ok(container.env.some(({ name, value }) =>
    name === 'GOOGLE_APPLICATION_CREDENTIALS' && value === supportVertexPath));
  const mount = container.volumeMounts.find(({ mountPath }) => supportVertexPath.startsWith(mountPath + '/'));
  assert.ok(mount?.readOnly);
  const vertex = pod.volumes.find(({ name }) => name === mount.name);
  assert.equal(vertex.secret.secretName, 'support-vertex');
  assert.ok(vertex.secret.items.some(({ key, path }) =>
    key === 'service-account.json' && mount.mountPath + '/' + path === supportVertexPath));
}
assert.ok(read(supportRoot, 'frontend/src/service/support/api.ts').includes('VITE_SUPPORT_SOCKET_URL'));
