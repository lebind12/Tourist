import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { writeChangeDoc } from './changes.mjs';
import {
  appendAbandonedTurn, appendAdditionalPrompt, appendContinuedResponse, appendPrompt, appendResponse, withRecordsLock,
} from './conversation.mjs';
import { hasDevlogEntry } from './devlog.mjs';
import { logHookError, removeCaptureDir } from './hook.mjs';
import { localDate, localTime, stateDir } from './paths.mjs';
import { redact } from './redact.mjs';
import { diffSnapshots, snapshot } from './snapshot.mjs';
import { allocateTurnId, loadTurn, saveTurn } from './turn.mjs';

const maxOpenTurnAge = 6 * 60 * 60 * 1000;

function onSigterm(root, name, recover) {
  const listener = () => {
    try {
      recover();
    } catch (error) {
      logHookError(root, name, error);
    }
    logHookError(root, name, 'SIGTERM');
    process.exit(0);
  };
  process.on('SIGTERM', listener);
  return () => process.off('SIGTERM', listener);
}

export async function beginTurn({
  root, sessionId, agent, model, prompt, tracksEdits, now = new Date(),
}, { getStartLine } = {}) {
  const state = loadTurn(root, sessionId);
  if (state && !state.finished) {
    const expired = now.getTime() - Date.parse(state.startedAt) > maxOpenTurnAge;
    if (!expired) {
      appendAdditionalPrompt(root, state.date, state.turnId, prompt);
      return { turnId: state.turnId, continued: true };
    }
    appendAbandonedTurn(root, state.date, state.turnId);
    removeCaptureDir(root, 'UserPromptSubmit', state.captureDir);
  }

  const startLine = getStartLine?.();
  const date = localDate(now);
  const turnId = allocateTurnId(root, date);
  appendPrompt(root, date, turnId, localTime(now), prompt, { agent, model });
  const next = {
    turnId, date, startedAt: now.toISOString(), snapshot: null, captureDir: null,
    startLine, prompt: redact(prompt ?? ''), tracksEdits, touched: [],
  };

  function saveBaseline() {
    try {
      next.snapshot = snapshot(root);
    } finally {
      saveTurn(root, sessionId, next);
    }
  }

  const removeSignalListener = onSigterm(root, 'UserPromptSubmit', saveBaseline);
  try {
    const targetsPath = join(root, 'scripts/capture/targets.yaml');
    if (existsSync(targetsPath)) {
      const { loadTargets, runCapture } = await import('../../capture/capture.mjs');
      const { targets, configError } = loadTargets(targetsPath);
      if (configError) throw new Error(configError);
      if (targets.some(({ target }) => target?.auto === true)) {
        next.captureDir = join(root, 'docs/assets/captures', date, turnId.slice(date.length + 1));
        saveTurn(root, sessionId, next);
        await runCapture({
          root, targetsPath, outDir: join(next.captureDir, 'before'), autoOnly: true, deadlineMs: 40_000,
        });
      }
    }
  } finally {
    try {
      saveBaseline();
    } finally {
      removeSignalListener();
    }
  }
  return { turnId, continued: false };
}

export function currentTurn({ root, sessionId }) {
  const state = loadTurn(root, sessionId);
  return state && !state.finished ? state.turnId : null;
}

export function touchFiles({ root, sessionId, paths }) {
  const normalizedPaths = [];
  for (const path of paths) {
    if (typeof path !== 'string' || !path) continue;
    const normalized = relative(root, resolve(root, path));
    if (!normalized || isAbsolute(normalized) || normalized === '..' || normalized.startsWith(`..${sep}`)) continue;
    normalizedPaths.push(normalized.split(sep).join('/'));
  }
  if (!normalizedPaths.length || !currentTurn({ root, sessionId })) return;

  const lock = join(stateDir(root), `touch-${encodeURIComponent(sessionId)}.lock`);
  withRecordsLock(lock, () => {
    const state = loadTurn(root, sessionId);
    if (!state || state.finished) return;
    const touched = new Set(state.touched);
    const previousSize = touched.size;
    for (const path of normalizedPaths) touched.add(path);
    if (touched.size !== previousSize) saveTurn(root, sessionId, { ...state, touched: [...touched] });
  });
}

export async function finishTurn({
  root, sessionId, response, stopActive, now = new Date(),
}, { readTranscript, onInterrupted } = {}) {
  const state = loadTurn(root, sessionId);
  const noTurn = { turnId: null, block: false, changedFiles: [] };
  if (!state && stopActive) return noTurn;
  const withoutPrompt = !state || (state.finished && !stopActive);

  const next = { ...state };
  let recover = () => {
    if (state) saveTurn(root, sessionId, { ...next, finished: true });
  };
  const removeSignalListener = onSigterm(root, 'Stop', () => recover());
  try {
    try {
      const { text, lastLine } = readTranscript ? await readTranscript(state) : { text: response };
      if (text) {
        if (withoutPrompt) {
          const date = localDate(now);
          const turnId = allocateTurnId(root, date);
          appendResponse(root, date, turnId, text, '프롬프트 기록 없음');
          saveTurn(root, sessionId, {
            turnId, date, startedAt: now.toISOString(), snapshot: null, captureDir: null,
            finished: true, responseLine: lastLine,
          });
          logHookError(root, 'Stop', `${turnId}: No baseline snapshot; change detection skipped`);
          return { ...noTurn, turnId };
        }
        if (state.responseLine != null || state.responseLogged) {
          appendContinuedResponse(root, state.date, state.turnId, text);
        } else {
          appendResponse(root, state.date, state.turnId, text);
        }
        if (lastLine != null) next.responseLine = lastLine;
        else next.responseLogged = true;
      }
    } catch (error) {
      logHookError(root, 'Stop', error);
    }
    if (withoutPrompt) return noTurn;

    const { date, turnId, snapshot: before, captureDir, blockedChangedFiles } = state;
    const needsDevlogCheck = !stopActive && !state.blocked && !state.responseLogged;
    const needsCapture = captureDir && !state.finished && !state.afterCaptured;
    let changedFiles = [];
    if (before && (!state.finished || blockedChangedFiles)) {
      const files = diffSnapshots(before, snapshot(root));
      const touched = new Set(state.touched);
      changedFiles = state.tracksEdits ? files.filter((path) => touched.has(path)) : files;
      // Give SIGTERM a chance to run after the synchronous Git snapshot.
      await setImmediate();
    }

    if (blockedChangedFiles) {
      if (!isDeepStrictEqual(blockedChangedFiles, changedFiles)) {
        logHookError(root, 'Stop', `${turnId}: 변경 파일 목록이 첫 Stop 이후 달라짐 ${JSON.stringify(changedFiles)}`);
      }
      delete next.blockedChangedFiles;
    }

    function closeTurn(interrupted = false) {
      const result = { turnId, block: false, changedFiles };
      if (needsDevlogCheck && changedFiles.length) {
        try {
          if (!hasDevlogEntry(root, date, turnId)) {
            const files = changedFiles.slice(0, 10).join(', ');
            result.block = true;
            result.reason = `이번 대화(${turnId})에서 코드가 바뀌었습니다(${files}). docs/devlog/${date}.md에 '## ${turnId}' 항목으로 요청 요약, 한 일, 결정과 이유, 결과를 쓰고 끝내세요.`;
            next.blocked = true;
            next.blockedChangedFiles = changedFiles;
          }
        } catch (error) {
          logHookError(root, 'Stop', error);
        }
      }
      next.finished = interrupted || !result.block;
      if (interrupted || !state.finished || next.responseLine !== state.responseLine ||
          next.responseLogged !== state.responseLogged || blockedChangedFiles) {
        saveTurn(root, sessionId, next);
      }
      return result;
    }

    if (needsCapture && changedFiles.length) {
      const outDir = join(captureDir, 'after');
      const metaPath = join(outDir, 'meta.json');
      let beforeCapture;
      function recordComparison(after) {
        next.afterCaptured = true;
        writeChangeDoc(root, { date, turnId, prompt: state.prompt ?? '', changedFiles, before: beforeCapture, after });
      }
      function removeIncompleteCapture() {
        if (!next.afterCaptured && !existsSync(metaPath)) {
          removeCaptureDir(root, 'Stop', captureDir);
          next.captureDir = null;
        }
      }

      recover = () => {
        try {
          removeIncompleteCapture();
          if (beforeCapture && existsSync(metaPath)) {
            recordComparison(JSON.parse(readFileSync(metaPath, 'utf8')));
          }
        } catch (error) {
          logHookError(root, 'Stop', error);
        }
        const result = closeTurn(true);
        onInterrupted?.(result);
      };
      try {
        saveTurn(root, sessionId, next);
        beforeCapture = JSON.parse(readFileSync(join(captureDir, 'before/meta.json'), 'utf8'));
        const { runCapture } = await import('../../capture/capture.mjs');
        const after = await runCapture({
          root, targetsPath: join(root, 'scripts/capture/targets.yaml'),
          outDir, autoOnly: true, deadlineMs: 120_000,
        });
        recordComparison(after);
      } catch (error) {
        logHookError(root, 'Stop', error);
        removeIncompleteCapture();
      }
    } else if (needsCapture) {
      removeCaptureDir(root, 'Stop', captureDir);
      next.captureDir = null;
    }
    return closeTurn();
  } finally {
    removeSignalListener();
  }
}
