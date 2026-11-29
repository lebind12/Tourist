import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAllDocuments, parse } from 'yaml';

const resources = parseAllDocuments(readFileSync(0, 'utf8')).map((doc) => doc.toJSON());
const get = (kind, name) => resources.find((object) => object.kind === kind && object.metadata.name === name);
const routes = resources
  .filter(({ kind, spec }) => kind === 'HTTPRoute' && spec.parentRefs.some(({ sectionName }) => sectionName === 'https'))
  .flatMap(({ spec }) => spec.rules.flatMap(({ matches, backendRefs }) =>
    matches.map(({ path }) => ({ ...path, backend: backendRefs[0].name }))));

const holiday = parse(readFileSync(new URL('../../contracts/holiday.yaml', import.meta.url), 'utf8'));
for (const path of [
  ...Object.keys(holiday.paths), '/holiday/.well-known/jwks.json', '/admin/events', '/admin/events/{eventId}', '/admin/queue',
]) {
  const concretePath = path.replaceAll(/\{[^}]+\}/g, 'test-id');
  const expected = /\/queue-tickets(?:\/|$)|\/jwks\.json$|^\/admin\/queue$/.test(concretePath)
    ? 'queue-app'
    : 'booking-app';
  const selected = routes.filter(({ type, value }) => {
    if (type === 'RegularExpression') return new RegExp(value).test(concretePath);
    return concretePath === value || (type === 'PathPrefix' && concretePath.startsWith(value + '/'));
  });
  assert.deepEqual(selected.map(({ backend }) => backend), [expected], concretePath);
}

assert.deepEqual(routes.filter(({ value }) => value === '/admin/support-traces'),
  [{ backend: 'support', type: 'PathPrefix', value: '/admin/support-traces' }]);
const project = parse(readFileSync(new URL('../../contracts/project-rag.yaml', import.meta.url), 'utf8'));
for (const path of Object.keys(project.paths)) {
  const selected = routes.filter(({ type, value }) =>
    path === value || (type === 'PathPrefix' && path.startsWith(value + '/')));
  assert.deepEqual(selected.map(({ backend }) => backend), ['support'], path);
}
const queueRoute = get('HTTPRoute', 'queue-api');
assert.ok(queueRoute.spec.rules[0].matches.some(({ method, path }) =>
  method === 'GET' && path.type === 'Exact' && path.value === '/admin/queue'));
assert.deepEqual(routes.filter(({ value }) => value === '/admin/traffic'),
  [{ backend: 'crowd', type: 'PathPrefix', value: '/admin/traffic' }]);
assert.ok(routes.every(({ value }) => value !== '/admin/support-lab' && !value.startsWith('/internal/')));
assert.equal(get('Issuer', 'letsencrypt'), undefined);
assert.equal(get('Certificate', 'tourist-api').spec.issuerRef.name, 'letsencrypt');
const site = resources.find(({ kind, metadata }) => kind === 'ConfigMap' && metadata.name.startsWith('tourist-site-'));
assert.ok(site, 'tourist-site ConfigMap');
assert.equal(site.data.ACME_EMAIL, undefined);

assert.equal(get('GatewayClass', 'tourist-envoy').metadata.namespace, undefined);
for (const name of ['booking-app', 'queue-app', 'support', 'crowd', 'alloy', 'queue-redis', 'collector-daily', 'collector-roll']) {
  const workload = resources.find(({ metadata, kind }) =>
    metadata.name === name && ['Deployment', 'StatefulSet', 'CronJob'].includes(kind));
  const pod = workload.kind === 'CronJob' ? workload.spec.jobTemplate.spec.template.spec : workload.spec.template.spec;
  assert.equal(workload.metadata.namespace, 'tourist', name);
  assert.equal(pod.securityContext.runAsNonRoot, true, name);
  assert.ok(pod.securityContext.runAsUser > 0, name);
  assert.equal(pod.securityContext.seccompProfile.type, 'RuntimeDefault', name);
  for (const { securityContext } of pod.containers) {
    assert.equal(securityContext.allowPrivilegeEscalation, false, name);
    assert.equal(securityContext.readOnlyRootFilesystem, true, name);
    assert.deepEqual(securityContext.capabilities.drop, ['ALL'], name);
  }
}

const daily = get('CronJob', 'collector-daily').spec.jobTemplate.spec.template.spec;
const volume = daily.volumes.find(({ persistentVolumeClaim }) => persistentVolumeClaim);
assert.ok(get('PersistentVolumeClaim', volume.persistentVolumeClaim.claimName));
assert.equal(daily.containers[0].volumeMounts.find(({ name }) => name === volume.name).mountPath, '/app/data');
const roll = get('CronJob', 'collector-roll').spec.jobTemplate.spec.template.spec.containers[0];
assert.deepEqual(roll.args, ['daily', 'roll']);
assert.equal(roll.command, undefined);
const kafka = get('Kafka', 'tourist').spec.kafka.listeners[0];
assert.deepEqual(kafka.networkPolicyPeers.map(({ podSelector }) => podSelector.matchLabels.app), ['booking-app', 'queue-app']);
assert.equal(get('KafkaNodePool', 'broker').spec.storage.class, undefined);
const crowd = get('Deployment', 'crowd');
assert.equal(crowd.spec.replicas, 1);
assert.equal(crowd.spec.template.spec.initContainers, undefined);
assert.equal(crowd.spec.strategy.type, 'Recreate');
assert.equal(crowd.spec.template.spec.securityContext.fsGroup, 10001);
assert.equal(get('Service', 'crowd').spec.type, 'ClusterIP');
assert.equal(get('Service', 'crowd').spec.ports[0].port, 18082);
assert.ok(get('PersistentVolumeClaim', 'crowd-state'));
const crowdPolicy = get('NetworkPolicy', 'crowd').spec;
assert.deepEqual(crowdPolicy.policyTypes, ['Ingress', 'Egress']);
assert.deepEqual(crowdPolicy.egress.flatMap(({ ports }) => ports.map(({ port }) => port)), [8081, 8080, 53, 53]);
assert.deepEqual(get('NetworkPolicy', 'queue-app').spec.ingress[0].from[0].podSelector.matchLabels, { app: 'crowd' });
assert.equal(get('StatefulSet', 'queue-redis').spec.volumeClaimTemplates[0].spec.storageClassName, undefined);

console.log('Rendered routes, external Issuer, namespaces, pod security, collector jobs, storage and Kafka peers passed.');
