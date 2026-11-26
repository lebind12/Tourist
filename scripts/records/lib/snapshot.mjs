import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { codePathspec } from './paths.mjs';

export function snapshot(root) {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '--', ...codePathspec], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const hashes = new Map();

  for (const path of files.split('\0')) {
    if (!path) continue;

    try {
      const file = join(root, path);
      const stat = lstatSync(file);
      if (!stat.isFile() && !stat.isSymbolicLink()) continue;

      const content = stat.isSymbolicLink() ? readlinkSync(file, { encoding: 'buffer' }) : readFileSync(file);
      hashes.set(path, createHash('sha1').update(content).digest('hex'));
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    }
  }

  return Object.fromEntries(hashes);
}

export function diffSnapshots(a, b) {
  const paths = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...paths].filter((path) => a[path] !== b[path]).sort();
}
