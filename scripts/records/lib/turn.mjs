import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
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

function writeAtomically(path, value) {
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
      if (remaining <= 0) throw new Error('Timed out acquiring records lock: ' + path);
      if (reclaimStaleLock(path)) continue;
      Atomics.wait(waitBuffer, 0, 0, Math.min(10, remaining));
    }
  }
}

export function allocateTurnId(root, date) {
  const state = stateDir(root);
  const counterPath = join(state, 'counters', date);
  const lockPath = join(state, 'lock');
  mkdirSync(dirname(counterPath), { recursive: true });
  acquireLock(lockPath);
  try {
    const previous = readIfPresent(counterPath);
    const next = previous === null ? 1 : Number(previous) + 1;
    if (!Number.isSafeInteger(next) || next <= 0) {
      throw new Error('Invalid records counter: ' + counterPath);
    }
    writeAtomically(counterPath, String(next));
    return date + '-T' + String(next).padStart(3, '0');
  } finally {
    rmdirSync(lockPath);
  }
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

export function clearTurn(root, sessionId) {
  rmSync(turnPath(root, sessionId), { force: true });
}
