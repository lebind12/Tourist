import { appendFileSync, mkdirSync, readFileSync, realpathSync, rmdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { repoRoot, stateDir } from './paths.mjs';
import { redact } from './redact.mjs';

export function isHookEntry(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
}

export function logHookError(root, name, error) {
  try {
    const directory = stateDir(root);
    mkdirSync(directory, { recursive: true });
    appendFileSync(join(directory, 'errors.log'), `${new Date().toISOString()} ${name}: ${redact(String(error))}\n`);
  } catch {
    // The hook must still exit successfully if state storage is unavailable.
  }
}

export function removeAutoCaptures(root, name, captureDir) {
  if (!captureDir) return;
  try {
    rmSync(join(captureDir, 'before'), { recursive: true, force: true });
    rmSync(join(captureDir, 'after'), { recursive: true, force: true });
    rmdirSync(captureDir);
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') {
      logHookError(root, name, error);
    }
  }
}

export async function runHook(name, handle, root = repoRoot()) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'));
    if (typeof input.session_id !== 'string' || !input.session_id) {
      throw new Error('Missing session_id');
    }
    return await handle(root, input);
  } catch (error) {
    logHookError(root, name, error);
  }
}
