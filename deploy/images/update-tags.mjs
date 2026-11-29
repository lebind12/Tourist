import { readFileSync, writeFileSync } from 'node:fs';
import { parseDocument } from 'yaml';

const revision = process.argv[2];
if (!/^[0-9a-f]{40}$/.test(revision ?? '')) {
  throw new Error('Expected a full Git commit SHA.');
}

const path = new URL('../k8s/kustomization.yaml', import.meta.url);
const document = parseDocument(readFileSync(path, 'utf8'));
const images = document.get('images').toJSON();
const expected = ['booking-app', 'queue-app', 'support', 'collector']
  .map((name) => `ghcr.io/lebind12/tourist-${name}`);
const published = new Set([...expected, 'ghcr.io/lebind12/tourist-crowd']);

const configured = new Set(images.map((image) => image.name));
if (images.length !== configured.size || !expected.every((name) => configured.has(name))
    || !images.every((image) => published.has(image.name))) {
  throw new Error('Kustomize image names must match the published images.');
}

for (const [index] of images.entries()) {
  document.setIn(['images', index, 'newTag'], revision);
}

writeFileSync(path, document.toString());
