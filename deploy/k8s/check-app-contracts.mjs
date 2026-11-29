import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';

const [, , eventsRoot, holidayRoot, supportRoot, crowdRoot] = process.argv;
assert.ok(eventsRoot && holidayRoot && supportRoot && crowdRoot,
  'Usage: node deploy/k8s/check-app-contracts.mjs EVENTS_ROOT HOLIDAY_ROOT SUPPORT_ROOT CROWD_ROOT < rendered.yaml');
const resources = parseAllDocuments(readFileSync(0, 'utf8')).map((doc) => {
  assert.deepEqual(doc.errors, []);
  return doc.toJSON();
}).filter(Boolean);
const get = (kind, name) => {
  const resource = resources.find((object) => object.kind === kind && object.metadata.name === name);
  assert.ok(resource, `${kind}/${name}`);
  return resource;
};
const read = (root, path) => readFileSync(resolve(root, path), 'utf8');
const env = (app) => Object.fromEntries(get('Deployment', app).spec.template.spec.containers[0].env
  .map(({ name, ...setting }) => [name, setting]));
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
const retentionBytes = Number(localKafka.KAFKA_LOG_RETENTION_BYTES ?? -1);
assert.deepEqual(resources.filter(({ kind }) => kind === 'KafkaTopic').map(({ metadata }) => metadata.name).sort(),
  topics.sort());
for (const topic of topics) {
  const { metadata, spec } = get('KafkaTopic', topic);
  assert.equal(metadata.labels['strimzi.io/cluster'], 'tourist', topic);
  assert.equal(spec.partitions, partitions, topic);
  assert.equal(spec.replicas, replicas, topic);
  assert.equal(spec.config['retention.ms'], retentionMs, topic);
  assert.equal(spec.config['retention.bytes'], retentionBytes, topic);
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
assert.match(read(supportRoot, 'support/src/tourist_support/storage.py'), /SUPPORT_DB_POOL_MAX/);
assert.equal(support.SUPPORT_DB_POOL_MAX.value, '4');

const supportContainer = get('Deployment', 'support').spec.template.spec.containers[0];
assert.match(supportSource, /@app.get\("\/ready"\)/);
assert.equal(supportContainer.readinessProbe.httpGet.path, '/ready');
assert.ok(supportContainer.readinessProbe.timeoutSeconds > 2);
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

const guide = read(fileURLToPath(new URL('../..', import.meta.url)), 'docs/guides/deploy.md');
for (const [root, path, name] of [
  [holidayRoot, 'frontend/src/holiday/HolidayApp.tsx', 'VITE_HOLIDAY_BOOKING'],
  [supportRoot, 'frontend/src/service/support/api.ts', 'VITE_SUPPORT_SOCKET_URL'],
]) {
  assert.ok(read(root, path).includes(name), name);
  assert.ok(guide.includes(name), name);
}

console.log('Rendered deploy settings match the reservation, holiday, admin, support, crowd and Vite source contracts.');
