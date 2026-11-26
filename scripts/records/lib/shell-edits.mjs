import { mkdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stateDir } from './paths.mjs';
import { diffSnapshots, snapshot } from './snapshot.mjs';
import { loadTurn, saveTurn, withSessionLock, writeAtomically } from './turn.mjs';

function directory(root, sessionId, turnId) {
  return join(stateDir(root), 'shell', `session-${encodeURIComponent(sessionId)}`, `turn-${encodeURIComponent(turnId)}`);
}

function snapshotFile(root, sessionId, turnId, toolUseId) {
  if (typeof toolUseId !== 'string' || !toolUseId) throw new Error('Missing tool_use_id');
  return join(directory(root, sessionId, turnId), `${encodeURIComponent(toolUseId)}.json`);
}

export function saveShellSnapshot({ root, sessionId, toolUseId, runInBackground, mayRunInBackground }) {
  const state = loadTurn(root, sessionId);
  if (!state || state.finished) return;
  const path = snapshotFile(root, sessionId, state.turnId, toolUseId);
  const before = snapshot(root);
  withSessionLock(root, sessionId, () => {
    const latest = loadTurn(root, sessionId);
    if (latest?.turnId !== state.turnId || latest.finished) return;
    if ((runInBackground && !latest.backgroundShell) || (mayRunInBackground && !latest.mayRunInBackground)) {
      saveTurn(root, sessionId, {
        ...latest,
        backgroundShell: latest.backgroundShell || runInBackground,
        mayRunInBackground: latest.mayRunInBackground || mayRunInBackground,
      });
    }
    mkdirSync(directory(root, sessionId, state.turnId), { recursive: true });
    writeAtomically(path, JSON.stringify(before));
  });
}

export function shellChanges({ root, sessionId, toolUseId }) {
  const state = loadTurn(root, sessionId);
  if (!state || state.finished) return null;
  const path = snapshotFile(root, sessionId, state.turnId, toolUseId);
  let source;
  try {
    source = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    return { turnId: state.turnId, paths: diffSnapshots(JSON.parse(source), snapshot(root)) };
  } finally {
    rmSync(path, { force: true });
  }
}

export function clearShellSnapshots(root, sessionId, turnId) {
  const turnDirectory = directory(root, sessionId, turnId);
  withSessionLock(root, sessionId, () => {
    rmSync(turnDirectory, { recursive: true, force: true });
    try {
      rmdirSync(dirname(turnDirectory));
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
    }
  });
}
