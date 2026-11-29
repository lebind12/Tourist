import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { checkNetworkPolicy } from './check-network-policy.mjs';

const [, , eventsRoot, holidayRoot, supportRoot, crowdRoot] = process.argv;
assert.ok(eventsRoot && holidayRoot && supportRoot && crowdRoot,
  'Usage: node deploy/k8s/check-app-contracts.mjs EVENTS_ROOT HOLIDAY_ROOT SUPPORT_ROOT CROWD_ROOT < rendered.yaml');
const resources = parseAllDocuments(readFileSync(0, 'utf8')).map((doc) => {
  assert.deepEqual(doc.errors, []);
  return doc.toJSON();
}).filter(Boolean);
checkNetworkPolicy(resources);
const get = (kind, name) => {
  const resource = resources.find((object) => object.kind === kind && object.metadata.name === name);
  assert.ok(resource, `${kind}/${name}`);
  return resource;
};
const read = (root, path) => readFileSync(resolve(root, path), 'utf8');
const podFor = (app) => get('Deployment', app).spec.template.spec;
const env = (app) => {
  const entries = podFor(app).containers[0].env.map(({ name, ...setting }) => [name, setting]);
  assert.equal(new Set(entries.map(([name]) => name)).size, entries.length, `Duplicate environment name in ${app}`);
  return Object.fromEntries(entries);
};
const secret = (name, key) => ({ valueFrom: { secretKeyRef: { name, key } } });

const bookingConfig = 'backend/booking-app/src/main/resources/application.yaml';
const queueConfig = 'backend/queue-app/src/main/resources/application.yaml';
const relay = 'backend/booking-app/src/main/java/dev/tourist/booking/config/ReservationRelays.java';
const consumer = 'backend/queue-app/src/main/java/dev/tourist/queue/internal/HolidayAdmissionEvents.java';
const adminAuth = 'backend/member/src/main/java/dev/tourist/member/internal/admin/AdminAuthController.java';

for (const [root, source, app] of [
  [eventsRoot, relay, 'booking-app'],
  [holidayRoot, relay, 'booking-app'],
  [holidayRoot, consumer, 'queue-app'],
]) {
  const config = read(root, source);
  const kafkaEnv = config.match(/\$\{(TOURIST_KAFKA_[A-Z_]+):/)?.[1];
  const profile = config.match(/@Profile\("([^"]+)"\)/)?.[1];
  assert.ok(kafkaEnv && profile, source);
  const appEnv = env(app);
  assert.equal(appEnv[kafkaEnv]?.value, 'tourist-kafka-bootstrap:9092', app);
  assert.equal(appEnv.SPRING_PROFILES_ACTIVE?.value, profile, app);
  assert.equal(appEnv.SPRING_KAFKA_BOOTSTRAP_SERVERS, undefined, app);
}
const localTopics = read(holidayRoot, 'deploy/local/init-reservation-topic.sh');
const topics = localTopics.match(/for topic in ([^;]+);/)?.[1].split(' ');
const topicShape = localTopics.match(/--partitions (\d+) --replication-factor (\d+)/);
assert.ok(topics && topicShape);
const [partitions, replicas] = topicShape.slice(1).map(Number);
const localCompose = parse(read(holidayRoot, 'deploy/local/compose.yaml'));
const localKafka = localCompose.services.kafka.environment;
const retentionMs = Number(localKafka.KAFKA_LOG_RETENTION_MS ??
  Number(localKafka.KAFKA_LOG_RETENTION_MINUTES ?? Number(localKafka.KAFKA_LOG_RETENTION_HOURS ?? 168) * 60) * 60_000);
const brokerCap = get('Kafka', 'tourist').spec.kafka.config['log.retention.bytes'];
assert.equal(brokerCap, 512 * 1024 ** 2);
assert.deepEqual(resources.filter(({ kind }) => kind === 'KafkaTopic').map(({ metadata }) => metadata.name).sort(),
  topics.sort());
for (const topic of topics) {
  const { metadata, spec } = get('KafkaTopic', topic);
  assert.equal(metadata.labels['strimzi.io/cluster'], 'tourist', topic);
  assert.equal(spec.partitions, partitions, topic);
  assert.equal(spec.replicas, replicas, topic);
  assert.equal(spec.config['retention.ms'], retentionMs, topic);
  assert.equal(spec.config['retention.bytes'], brokerCap, topic);
}
assert.equal(get('Kafka', 'tourist').spec.kafka.config['auto.create.topics.enable'], false);

const booking = env('booking-app');
const bookingSource = read(holidayRoot, bookingConfig);
assert.match(bookingSource, /\badmission-jwks-url:/);
const queueService = get('Service', 'queue-app');
assert.equal(queueService.spec.selector.app, 'queue-app');
assert.deepEqual(booking.TOURIST_HOLIDAY_ADMISSION_JWKS_URL, {
  value: `http://queue-app:${queueService.spec.ports[0].port}/holiday/.well-known/jwks.json`,
});
const adminSource = read(eventsRoot, adminAuth);
for (const name of ['TOURIST_ADMIN_OWNER_PASSWORD', 'TOURIST_ADMIN_TRUSTED_PROXIES']) {
  assert.ok(adminSource.includes(name), name);
  assert.deepEqual(booking[name], secret('booking-admin', name), name);
}

const queue = env('queue-app');
const queueSource = read(holidayRoot, queueConfig);
for (const [name, expected] of Object.entries({
  TOURIST_QUEUE_TICKET_SECRET: secret('queue-runtime', 'TOURIST_QUEUE_TICKET_SECRET'),
  TOURIST_QUEUE_JWT_KID: secret('queue-signing', 'kid'),
  TOURIST_QUEUE_JWT_PRIVATE_KEY_PATH: { value: '/run/keys/admission/private.pem' },
  TOURIST_QUEUE_JWT_PUBLIC_KEY_PATH: { value: '/run/keys/admission/public.pem' },
  TOURIST_QUEUE_TRANSPORT_BASE_URL: { value: 'http://booking-app:8080' },
  TOURIST_QUEUE_MONITOR_EVENT_ID: { value: 'seollal' },
  TOURIST_QUEUE_ADMIN_JWKS_URL: { value: 'http://booking-app:8080/member/.well-known/jwks.json' },
})) {
  assert.ok(queueSource.includes(name), name);
  assert.deepEqual(queue[name], expected, name);
}
const queuePod = get('Deployment', 'queue-app').spec.template.spec;
const signing = queuePod.volumes.find(({ name }) => name === 'admission-key').secret;
assert.equal(signing.secretName, 'queue-signing');
assert.deepEqual(signing.items, ['private.pem', 'public.pem'].map((pem) => ({ key: pem, path: pem })));
assert.ok(queuePod.containers[0].volumeMounts.some(({ name, mountPath, readOnly }) =>
  name === 'admission-key' && mountPath === '/run/keys/admission' && readOnly));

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
  '-EB', fileURLToPath(new URL('check-support-readiness.py', import.meta.url)),
  supportRoot, support.SUPPORT_DB_POOL_MAX.value,
], { encoding: 'utf8', timeout: 15_000 });
assert.ifError(readiness.error);
assert.equal(readiness.status, 0, readiness.stderr || readiness.stdout);
assert.equal(supportContainer.livenessProbe.httpGet.path, '/health');
assert.equal(supportContainer.envFrom, undefined);
assert.equal(support.SUPPORT_MIGRATION_DATABASE_URL, undefined);

const supportContract = read(supportRoot, 'support/README.md');
assert.match(supportContract, /^## 배포 계약$/m);
for (const [name, variable, dbSecret, command] of [
  ['support-migrate', 'SUPPORT_MIGRATION_DATABASE_URL', 'support-migrator',
    ['python', '-m', 'tourist_support.migrate']],
  ['support-regulations', 'SUPPORT_DATABASE_URL', 'support-runtime',
    ['python', '-m', 'tourist_support.regulation_cli', 'load']],
]) {
  const job = parse(readFileSync(new URL(`jobs/${name}.yaml`, import.meta.url), 'utf8'));
  assert.ok(supportContract.includes(command.join(' ')), name);
  assert.ok(supportContract.includes(variable), name);
  const [container] = job.spec.template.spec.containers;
  assert.deepEqual(container.command, command);
  assert.deepEqual(container.env[0], { name: variable, ...secret(dbSecret, variable) });
  assert.ok(!resources.some(({ kind, metadata }) => kind === 'Job' && metadata.name === name));
}

const crowdContract = read(crowdRoot, 'crowd/README.md');
assert.match(crowdContract, /^## 배포 계약$/m);
const crowdConfig = read(crowdRoot, 'crowd/src/tourist_crowd/config.py');
const crowd = env('crowd');
for (const [name, value] of Object.entries({
  CROWD_PROFILE: 'production',
  CROWD_BIND_HOST: '0.0.0.0',
  CROWD_STATE_FILE: '/var/lib/tourist-crowd/state/run.json',
  CROWD_QUEUE_INTERNAL_URL: 'http://queue-app:8081/internal/queue',
  CROWD_JWKS_URL: 'http://booking-app:8080/member/.well-known/jwks.json',
})) {
  assert.ok(crowdContract.includes(name) && crowdConfig.includes(name), name);
  assert.deepEqual(crowd[name], { value }, name);
}
const crowdBoundary = read(crowdRoot,
  'backend/queue-app/src/main/java/dev/tourist/queue/internal/CrowdBoundary.java');
assert.match(crowdBoundary, /TOURIST_QUEUE_CROWD_REMOTE_ENABLED/);
assert.match(crowdBoundary, /TOURIST_QUEUE_CROWD_TOKEN/);
assert.deepEqual(queue.TOURIST_QUEUE_CROWD_REMOTE_ENABLED, { value: 'true' });
assert.deepEqual(queue.TOURIST_QUEUE_CROWD_TOKEN, secret('crowd-runtime', 'TOURIST_QUEUE_CROWD_TOKEN'));
assert.deepEqual(crowd.TOURIST_QUEUE_CROWD_TOKEN, queue.TOURIST_QUEUE_CROWD_TOKEN);
assert.equal(crowd.CROWD_PUBLIC_TOKEN, undefined);
assert.equal(crowd.CROWD_ADMIN_TOKEN, undefined);
const crowdApi = read(crowdRoot, 'crowd/src/tourist_crowd/api.py');
for (const probe of ['readinessProbe', 'livenessProbe']) {
  const path = podFor('crowd').containers[0][probe].httpGet.path;
  assert.ok(crowdApi.includes(`Route("${path}",`), path);
}

const repo = fileURLToPath(new URL('../..', import.meta.url));
const guide = read(repo, 'docs/guides/deploy.md');
const secretTable = read(repo, 'deploy/k8s/README.md').split('## Secret 계약')[1];
const secretKeys = new Map();
for (const line of secretTable.split('\n')) {
  const columns = line.split('|');
  if (columns.length !== 4) continue;
  const names = [...columns[1].matchAll(/`([a-z0-9-]+)`/g)];
  const keys = [...columns[2].matchAll(/`([A-Z][A-Z0-9_]+|[a-z][a-z.-]+)`/g)].map((match) => match[1]);
  for (const [, name] of names) secretKeys.set(name, keys);
}
const created = [...guide.matchAll(/kubectl -n tourist create secret generic ([a-z0-9-]+)/g)]
  .map(([, name]) => name);
const envFileList = guide.match(/for secret in ([^;\n]+); do/)[1].trim().split(/\s+/);
assert.deepEqual([...new Set([...created, ...envFileList])].sort(),
  [...secretKeys.keys()].filter((name) => !['tourist-acme', 'tourist-api-tls'].includes(name)).sort(),
  'Secret names in the deploy guide and README');
assert.deepEqual(secretKeys.get('booking-db')?.sort(), [
  'BOOKING_APP_PASSWORD', 'SPRING_DATASOURCE_URL', 'SPRING_DATASOURCE_USERNAME',
  'TOURIST_MIGRATION_URL', 'TOURIST_MIGRATION_USERNAME', 'TOURIST_MIGRATOR_PASSWORD',
].sort());
assert.deepEqual(secretKeys.get('booking-payment'), ['TOSS_SECRET_KEY']);
assert.deepEqual(secretKeys.get('tourist-acme-contact'), ['ACME_EMAIL']);
assert.match(guide, /create secret generic booking-admin[^|]+--from-literal="TOURIST_ADMIN_TRUSTED_PROXIES=\$pod_cidrs"/);
assert.match(guide, /create secret generic tourist-acme-contact[^|]+--from-env-file="\$TOURIST_SECRET_DIR\/acme.env"/);
for (const name of ['booking-jwt', 'queue-signing', 'support-vertex']) {
  const command = guide.match(new RegExp(`kubectl -n tourist create secret generic ${name} [^|]+`))[0];
  const files = [...command.matchAll(/--from-file="?([a-z.-]+)=/g)].map(([, key]) => key);
  assert.deepEqual(files.sort(), [...secretKeys.get(name)].sort(), name);
}

for (const [app, config] of [['booking-app', bookingSource], ['queue-app', queueSource]]) {
  const pod = podFor(app);
  const [container] = pod.containers;
  const settings = env(app);
  const imported = (container.envFrom ?? []).flatMap(({ secretRef }) => {
    assert.ok(!secretRef.optional, secretRef.name);
    return secretKeys.get(secretRef.name) ?? [];
  });
  const emptyDefaults = [...config.matchAll(/\$\{([A-Z][A-Z0-9_]*):?\}/g)].map(([, name]) => name);
  for (const name of emptyDefaults.filter((name) => name !== 'TOURIST_QUEUE_LOCAL_ADMIN_TOKEN')) {
    const setting = settings[name];
    assert.ok(imported.includes(name) || setting?.value?.trim() ||
      (setting?.valueFrom?.secretKeyRef && !setting.valueFrom.secretKeyRef.optional),
    `${app} has no required value source for ${name}`);
  }
  for (const name of emptyDefaults.filter((name) => name.endsWith('_KEY_PATH'))) {
    const path = settings[name].value;
    const mount = container.volumeMounts.find(({ mountPath }) => path.startsWith(mountPath + '/'));
    assert.ok(mount?.readOnly, name);
    const volume = pod.volumes.find(({ name }) => name === mount.name);
    assert.ok(volume.secret.items.some(({ path: item }) => path === mount.mountPath + '/' + item), name);
  }
}

assert.deepEqual(podFor('booking-app').containers[0].envFrom.map(({ secretRef }) => secretRef.name).sort(),
  ['booking-db', 'booking-payment']);

const workloads = [
  ...resources.filter(({ kind }) => ['Deployment', 'StatefulSet', 'CronJob'].includes(kind)),
  ...['support-migrate', 'support-regulations'].map((name) =>
    parse(readFileSync(new URL(`jobs/${name}.yaml`, import.meta.url), 'utf8'))),
];
const seen = new Set(['tourist-acme-contact', 'tourist-acme', 'tourist-api-tls']);
for (const resource of workloads) {
  const spec = resource.spec.jobTemplate?.spec ?? resource.spec;
  const pod = spec.template.spec;
  const refs = [
    ...pod.containers.flatMap(({ env = [], envFrom = [] }) => [
      ...env.flatMap(({ valueFrom }) => valueFrom?.secretKeyRef ? [valueFrom.secretKeyRef] : []),
      ...envFrom.flatMap(({ secretRef }) => secretRef ? [secretRef] : []),
    ]),
    ...(pod.volumes ?? []).flatMap(({ secret }) => secret ?
      (secret.items ?? []).map(({ key }) => ({ name: secret.secretName, key })) : []),
  ];
  for (const { name, key } of refs) {
    assert.ok(secretKeys.has(name), name);
    if (key) assert.ok(secretKeys.get(name).includes(key), `${name}/${key}`);
    seen.add(name);
  }
}
assert.deepEqual([...seen].sort(), [...secretKeys.keys()].sort());

const regulationPod = workloads.find(({ metadata }) => metadata.name === 'support-regulations').spec.template.spec;
const supportVertexPath = '/run/keys/vertex/service-account.json';
for (const pod of [regulationPod, podFor('support')]) {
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
const supportFrontend = read(supportRoot, 'frontend/src/service/support/api.ts');
assert.ok(supportFrontend.includes('VITE_SUPPORT_SOCKET_URL'));
assert.ok(guide.includes('VITE_SUPPORT_SOCKET_URL'));
const holidayFrontend = read(holidayRoot, 'frontend/src/holiday/HolidayApp.tsx');
assert.match(holidayFrontend, /^const Booking = lazy\(\(\) => import\("\.\/Booking"\)\);$/m);

console.log('Rendered deploy settings match required values, network flows, Secret creation and app source contracts.');
