import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAllDocuments } from 'yaml';

const [, , output, ...manifests] = process.argv;
for (const path of manifests) {
  for (const document of parseAllDocuments(readFileSync(path, 'utf8'))) {
    const crd = document.toJSON();
    if (crd?.kind !== 'CustomResourceDefinition') continue;

    const { group, names, versions } = crd.spec;
    const directory = join(output, group);
    mkdirSync(directory, { recursive: true });
    for (const version of versions.filter(({ served }) => served)) {
      const name = `${names.kind.toLowerCase()}_${version.name}.json`;
      writeFileSync(join(directory, name), JSON.stringify(version.schema.openAPIV3Schema));
    }
  }
}
