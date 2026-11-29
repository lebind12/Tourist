import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, parseAllDocuments } from 'yaml';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const applications = ['booking-app', 'collector', 'crowd', 'queue-app'];
const argo = parseAllDocuments(read('deploy/argocd/tourist.yaml')).find((doc) => doc.get('kind') === 'Application').toJSON();
assert.equal(argo.spec.source.path, 'deploy/k8s');

const workflow = parse(read('.github/workflows/t12-images.yml'));
assert.deepEqual(workflow.jobs.image.strategy.matrix.include.map(({ app }) => app).sort(), applications);
const kustomization = parse(read(`${argo.spec.source.path}/kustomization.yaml`));
const repository = 'ghcr.io/lebind12/tourist-';
assert.deepEqual(kustomization.images.map(({ name }) => name).sort(), applications.map((app) => repository + app));

const manifest = readFileSync(0, 'utf8');
assert.doesNotMatch(manifest, /\bsupport\b|\bSUPPORT_[A-Z_]+\b/);
const resources = parseAllDocuments(manifest).map((doc) => doc.toJSON()).filter(Boolean);
const images = resources.flatMap(({ spec }) => (spec?.jobTemplate?.spec ?? spec)?.template?.spec?.containers ?? [])
  .map(({ image }) => image).filter((image) => image.startsWith(repository));
assert.deepEqual([...new Set(images)].sort(),
  kustomization.images.map(({ name, newTag }) => `${name}:${newTag}`).sort());

const routes = resources.filter(({ kind, spec }) =>
  kind === 'HTTPRoute' && spec.parentRefs.some(({ sectionName }) => sectionName === 'https'))
  .flatMap(({ spec }) => spec.rules.flatMap(({ matches, backendRefs }) =>
    matches.map((match) => ({ ...match, backend: backendRefs[0].name }))));

const contracts = ['admin', 'cart', 'holiday', 'lodging', 'member-auth', 'project-rag',
  'support-trace', 'support', 'system', 'tour', 'transport-booking', 'transport'];
const operations = new Set(['get', 'post', 'put', 'delete', 'patch']);
for (const contract of contracts) {
  for (const [path, item] of Object.entries(parse(read(`contracts/${contract}.yaml`)).paths)) {
    const concrete = path.replaceAll(/\{[^}]+\}/g, 'test-id');
    const expected = /^\/(?:support|project|admin\/(?:support|bot-metrics))/.test(concrete) ? []
      : /^\/admin\/traffic\//.test(concrete) ? ['crowd']
      : /\/queue-tickets(?:\/|$)|^\/admin\/queue$/.test(concrete) ? ['queue-app']
      : ['booking-app'];
    for (const method of Object.keys(item).filter((key) => operations.has(key))) {
      const selected = routes.filter(({ method: matchMethod, path: { type, value } }) =>
        (!matchMethod || matchMethod === method.toUpperCase()) &&
        (type === 'RegularExpression' ? new RegExp(value).test(concrete)
          : concrete === value || (type === 'PathPrefix' && concrete.startsWith(value + '/'))));
      assert.deepEqual(selected.map(({ backend }) => backend), expected, `${method.toUpperCase()} ${path}`);
    }
  }
}

console.log('Argo path, CI and rendered image inventories, and public API contracts passed.');
