import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stateDir } from './paths.mjs';

function readIfPresent(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export function writeAtomically(path, value) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, value);
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function reclaimStaleLock(path) {
  try {
    if (Date.now() - statSync(path).mtimeMs <= 10_000) return false;
    rmdirSync(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    throw error;
  }
}

function acquireLock(path) {
  const waitBuffer = new Int32Array(new SharedArrayBuffer(4));
  const deadline = performance.now() + 2000;
  while (true) {
    try {
      mkdirSync(path);
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const remaining = deadline - performance.now();
      if (remaining <= 0) {
        throw Object.assign(new Error(`Timed out acquiring records lock: ${path}`), { code: 'RECORDS_LOCK_TIMEOUT' });
      }
      if (reclaimStaleLock(path)) continue;
      Atomics.wait(waitBuffer, 0, 0, Math.min(10, remaining));
    }
  }
}

export function withRecordsLock(path, update) {
  acquireLock(path);
  try {
    return update();
  } finally {
    rmdirSync(path);
  }
}

export function withSessionLock(root, sessionId, update) {
  return withRecordsLock(join(stateDir(root), `touch-${encodeURIComponent(sessionId)}.lock`), update);
}

export function allocateTurnId(root, date) {
  const state = stateDir(root);
  const counterPath = join(state, 'counters', date);
  const lockPath = join(state, 'lock');
  mkdirSync(dirname(counterPath), { recursive: true });
  return withRecordsLock(lockPath, () => {
    const previous = readIfPresent(counterPath);
    const next = previous === null ? 1 : Number(previous) + 1;
    if (!Number.isSafeInteger(next) || next <= 0) {
      throw new Error('Invalid records counter: ' + counterPath);
    }
    writeAtomically(counterPath, String(next));
    return date + '-T' + String(next).padStart(3, '0');
  });
}

function turnPath(root, sessionId) {
  return join(stateDir(root), 'turns', encodeURIComponent(sessionId) + '.json');
}

export function saveTurn(root, sessionId, state) {
  const path = turnPath(root, sessionId);
  mkdirSync(dirname(path), { recursive: true });
  writeAtomically(path, JSON.stringify(state));
}

export function loadTurn(root, sessionId) {
  const contents = readIfPresent(turnPath(root, sessionId));
  return contents === null ? null : JSON.parse(contents);
}

export function* otherTurns(root, sessionId, onError) {
  const directory = dirname(turnPath(root, sessionId));
  const ownFile = encodeURIComponent(sessionId) + '.json';
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || entry.name === ownFile || !entry.name.endsWith('.json')) continue;
    try {
      const contents = readIfPresent(join(directory, entry.name));
      if (contents !== null) yield JSON.parse(contents);
    } catch (error) {
      onError(error);
    }
  }
}

export function clearTurn(root, sessionId) {
  rmSync(turnPath(root, sessionId), { force: true });
}
