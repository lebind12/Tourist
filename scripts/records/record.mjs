import { writeSync } from 'node:fs';
import { logHookError } from './lib/hook.mjs';
import { repoRoot } from './lib/paths.mjs';

const args = process.argv.slice(2);
const [command, agent, event] = args;
const root = repoRoot();
let output;
try {
  const { run } = await import('./lib/record-cli.mjs');
  output = await run(root, args);
} catch (error) {
  logHookError(root, command === 'hook' ? event ?? 'record' : 'record', error);
}

if (command === 'hook' && agent === 'antigravity' && output === undefined) {
  // An empty PreToolUse response leaves the tool's permission check in place.
  if (event === 'PreInvocation' || event === 'PostToolUse') output = {};
  else if (event === 'Stop') output = { decision: '' };
}
if (output !== undefined) writeSync(1, JSON.stringify(output) + '\n');
