import { writeSync } from 'node:fs';
import { logHookError } from './lib/hook.mjs';
import { repoRoot } from './lib/paths.mjs';

const args = process.argv.slice(2);
const [command, , event] = args;
const root = repoRoot();
let output;
try {
  const { run } = await import('./lib/record-cli.mjs');
  output = await run(root, args);
} catch (error) {
  logHookError(root, command === 'hook' ? event ?? 'record' : 'record', error);
}

if (output !== undefined) writeSync(1, JSON.stringify(output) + '\n');
