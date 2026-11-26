import { appendFileSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localDate, localTime, repoRoot, stateDir } from '../lib/paths.mjs';
import { redact } from '../lib/redact.mjs';
import { snapshot } from '../lib/snapshot.mjs';
import { allocateTurnId, saveTurn } from '../lib/turn.mjs';

export async function runHook(name, handle) {
  const root = repoRoot();
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    if (typeof input.session_id !== 'string' || !input.session_id) {
      throw new Error('Missing session_id');
    }
    await handle(root, input);
  } catch (error) {
    try {
      const directory = stateDir(root);
      mkdirSync(directory, { recursive: true });
      appendFileSync(join(directory, 'errors.log'), `${new Date().toISOString()} ${name}: ${redact(String(error))}\n`);
    } catch {
      // The hook must still exit successfully if state storage is unavailable.
    }
  }
}

export function quietSnapshot(root) {
  // execFileSync echoes Git's stderr before throwing. Let runHook log the error.
  const write = process.stderr.write;
  process.stderr.write = () => true;
  try {
    return snapshot(root);
  } finally {
    process.stderr.write = write;
  }
}

if (import.meta.main ?? (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))) {
  const now = new Date();
  await runHook('UserPromptSubmit', async (root, { session_id, prompt }) => {
    if (typeof prompt !== 'string') throw new Error('Missing prompt');

    const { appendPrompt } = await import('../lib/conversation.mjs');
    const date = localDate(now);
    const turnId = allocateTurnId(root, date);
    appendPrompt(root, date, turnId, localTime(now), prompt);
    saveTurn(root, session_id, {
      turnId,
      date,
      startedAt: now.toISOString(),
      snapshot: quietSnapshot(root),
      captureDir: null,
    });
  });
}
