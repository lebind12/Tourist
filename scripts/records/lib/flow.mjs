import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { formatChangedFiles, writeChangeDoc } from './changes.mjs';
import {
  appendAbandonedTurn, appendAdditionalPrompt, appendContinuedResponse, appendPrompt, appendResponse,
  appendUnattributedChanges,
} from './conversation.mjs';
import { hasDevlogEntry } from './devlog.mjs';
import { logHookError, removeAutoCaptures } from './hook.mjs';
import { localDate, localTime } from './paths.mjs';
import { redact } from './redact.mjs';
import { clearShellSnapshots } from './shell-edits.mjs';
import { diffSnapshots, snapshot } from './snapshot.mjs';
import { allocateTurnId, loadTurn, otherTurns, saveTurn, withSessionLock } from './turn.mjs';

const maxOpenTurnAge = 6 * 60 * 60 * 1000;

function expired(state, now) {
  return now.getTime() - Date.parse(state.startedAt) > maxOpenTurnAge;
}

function previousEdits(state, now) {
  const entries = (state?.previousEdits ?? []).filter(({ finishedAt }) =>
    now.getTime() - Date.parse(finishedAt) <= maxOpenTurnAge);
  if (state?.touched?.length || state?.shellTouched?.length) {
    const { touched, shellTouched, finishedAt = now.toISOString() } = state;
    entries.push({ touched, shellTouched, finishedAt });
  }
  return entries;
}

function cleanShellSnapshots(root, sessionId, turnId, hook) {
  try {
    clearShellSnapshots(root, sessionId, turnId);
  } catch (error) {
    logHookError(root, hook, error);
  }
}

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
}, { getStartLine, deduplicatePrompt = false } = {}) {
  const orcaSessionId = process.env.ORCA_AGENT_SESSION_ID;
  const promptHash = deduplicatePrompt && prompt
    ? createHash('sha256').update(prompt).digest('hex')
    : undefined;
  let state = loadTurn(root, sessionId);
  if (state && !state.finished) {
    state = withSessionLock(root, sessionId, () => {
      const latest = loadTurn(root, sessionId);
      if (!latest || latest.finished || expired(latest, now)) return latest;
      const newPrompt = !deduplicatePrompt || (promptHash !== undefined &&
        (latest.promptHash ? promptHash !== latest.promptHash : redact(prompt) !== latest.prompt));
      if (newPrompt) appendAdditionalPrompt(root, latest.date, latest.turnId, prompt);
      if ((newPrompt && promptHash) || (orcaSessionId && latest.orcaSessionId !== orcaSessionId)) {
        saveTurn(root, sessionId, {
          ...latest, orcaSessionId: orcaSessionId || latest.orcaSessionId,
          promptHash: promptHash ?? latest.promptHash,
        });
      }
      return latest;
    });
    if (state && !state.finished) {
      if (!expired(state, now)) return { turnId: state.turnId, continued: true };
      appendAbandonedTurn(root, state.date, state.turnId);
      removeAutoCaptures(root, 'UserPromptSubmit', state.captureDir);
      cleanShellSnapshots(root, sessionId, state.turnId, 'UserPromptSubmit');
    }
  }

  const startLine = getStartLine?.();
  const date = localDate(now);
  const turnId = allocateTurnId(root, date);
  appendPrompt(root, date, turnId, localTime(now), prompt, { agent, model });
  const next = {
    turnId, date, startedAt: now.toISOString(), snapshot: null, captureDir: null,
    startLine, prompt: redact(prompt ?? ''), promptHash, orcaSessionId, tracksEdits, touched: [],
  };
  const earlier = previousEdits(state, now);
  if (earlier.length) next.previousEdits = earlier;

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

export function activeTurnForCaller({ root, orcaSessionId, now = new Date() }) {
  let match = null;
  try {
    for (const state of otherTurns(root, '', (error) => logHookError(root, 'current', error))) {
      if (state.finished || expired(state, now)) continue;
      if (orcaSessionId && state.orcaSessionId !== orcaSessionId) continue;
      if (match !== null) return null;
      match = state.turnId;
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
  return match;
}

function realPathAllowMissing(path) {
  try {
    return realpathSync(path);
  } catch (error) {
    const parent = dirname(path);
    if (!['ENOENT', 'ENOTDIR'].includes(error.code) || parent === path) throw error;
    return join(realPathAllowMissing(parent), basename(path));
  }
}

export function touchFiles({ root, sessionId, paths }, { shellTurnId } = {}) {
  const turnId = currentTurn({ root, sessionId });
  if (!turnId || (shellTurnId && shellTurnId !== turnId)) return;
  const base = shellTurnId ? root : realpathSync(root);
  const normalizedPaths = [];
  for (const path of paths) {
    if (typeof path !== 'string' || !path) continue;
    const absolute = resolve(base, path);
    // Bash diffs already use Git paths, including the paths of symlinks themselves.
    const normalized = relative(base, shellTurnId ? absolute : realPathAllowMissing(absolute));
    if (!normalized || isAbsolute(normalized) || normalized === '..' || normalized.startsWith(`..${sep}`)) continue;
    normalizedPaths.push(normalized.split(sep).join('/'));
  }
  if (!normalizedPaths.length) return;

  try {
    withSessionLock(root, sessionId, () => {
      const state = loadTurn(root, sessionId);
      if (state?.turnId !== turnId || state.finished) return;
      const field = shellTurnId ? 'shellTouched' : 'touched';
      const touched = new Set(state[field]);
      const previousSize = touched.size;
      for (const path of normalizedPaths) touched.add(path);
      if (touched.size !== previousSize) saveTurn(root, sessionId, { ...state, [field]: [...touched] });
    });
  } catch (error) {
    if (error.code !== 'RECORDS_LOCK_TIMEOUT') throw error;
    logHookError(root, 'PostToolUse', `${turnId}: touch 누락 ${JSON.stringify(normalizedPaths)} (${error})`);
  }
}

function attributeChanges(root, sessionId, state, files, now) {
  const changed = [];
  const inferred = [];
  const unattributed = [];
  const direct = new Set(state.touched);
  const shell = new Set(state.shellTouched);
  const peerDirect = new Set();
  const peerShell = new Set();
  const started = Date.parse(state.startedAt);
  let hasOpenPeer = false;
  for (const peer of otherTurns(root, sessionId, (error) => {
    hasOpenPeer = true;
    logHookError(root, 'Stop', error);
  })) {
    const peerOpen = !peer.finished && !expired(peer, now);
    hasOpenPeer ||= peerOpen;
    for (const edits of [peer, ...(peer.previousEdits ?? [])]) {
      const ended = edits.finishedAt ?? edits.startedAt;
      if ((edits === peer && peerOpen) || Date.parse(ended) >= started) {
        for (const path of edits.touched ?? []) peerDirect.add(path);
        for (const path of edits.shellTouched ?? []) peerShell.add(path);
      }
    }
  }

  for (const path of files) {
    if (direct.has(path)) {
      changed.push(path);
    } else if (peerDirect.has(path)) {
      continue;
    } else if (peerShell.has(path)) {
      if (shell.has(path)) unattributed.push(path);
    } else if (shell.has(path)) {
      changed.push(path);
    } else if (hasOpenPeer || !state.backgroundShell) {
      unattributed.push(path);
    } else {
      changed.push(path);
      inferred.push(path);
    }
  }
  return { changed, inferred, unattributed };
}

export async function finishTurn({
  root, sessionId, response, stopActive, now = new Date(),
}, { readTranscript, onInterrupted, shellStillRunning = false } = {}) {
  const state = loadTurn(root, sessionId);
  const noTurn = { turnId: null, block: false, changedFiles: [] };
  if (!state && stopActive) return noTurn;
  const withoutPrompt = !state || (state.finished && !stopActive);

  const next = { ...state };
  function persistState() {
    const saved = withSessionLock(root, sessionId, () => {
      const latest = loadTurn(root, sessionId);
      if (latest?.turnId !== state.turnId) return false;
      for (const field of ['touched', 'shellTouched']) {
        if (latest[field] || next[field]) next[field] = [...new Set([...(next[field] ?? []), ...(latest[field] ?? [])])];
      }
      if (latest.backgroundShell) next.backgroundShell = true;
      if (next.finished) next.finishedAt ??= now.toISOString();
      saveTurn(root, sessionId, next);
      return true;
    });
    if (saved && next.finished) cleanShellSnapshots(root, sessionId, next.turnId, 'Stop');
  }
  let recover = () => {
    if (state) {
      next.finished = true;
      persistState();
    }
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
          const earlier = previousEdits(state, now);
          saveTurn(root, sessionId, {
            turnId, date, startedAt: now.toISOString(), snapshot: null, captureDir: null,
            finished: true, finishedAt: now.toISOString(), responseLine: lastLine,
            ...(earlier.length ? { previousEdits: earlier } : {}),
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
    const needsDevlogCheck = !stopActive && !state.blocked;
    const needsCapture = captureDir && !state.finished && !state.afterCaptured;
    let changedFiles = [];
    let inferredFiles = [];
    if (before && (!state.finished || blockedChangedFiles)) {
      const files = diffSnapshots(before, snapshot(root));
      // Give SIGTERM a chance to run after the synchronous Git snapshot.
      await setImmediate();
      changedFiles = files;
      if (state.tracksEdits && files.length) {
        const latest = loadTurn(root, sessionId);
        const edits = latest?.turnId === turnId ? latest : state;
        const backgroundShell = edits.backgroundShell || (shellStillRunning && edits.mayRunInBackground);
        const { changed, inferred, unattributed } = attributeChanges(
          root, sessionId, { ...edits, backgroundShell }, files, now,
        );
        changedFiles = changed;
        inferredFiles = inferred;
        if (unattributed.length && !isDeepStrictEqual(unattributed, state.unattributedFiles)) {
          const sample = unattributed.slice(0, 10);
          logHookError(root, 'Stop', `${turnId}: 미귀속 변경 ${unattributed.length}개 ${JSON.stringify(sample)}`);
          try {
            appendUnattributedChanges(root, date, turnId, unattributed.length, sample);
            next.unattributedFiles = unattributed;
          } catch (error) {
            logHookError(root, 'Stop', error);
          }
        }
      }
      if (inferredFiles.length || state.inferredTouched) next.inferredTouched = inferredFiles;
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
            const files = formatChangedFiles(changedFiles.slice(0, 10), inferredFiles).join(', ');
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
        persistState();
      }
      return result;
    }

    if (needsCapture && changedFiles.length) {
      const outDir = join(captureDir, 'after');
      const metaPath = join(outDir, 'meta.json');
      let beforeCapture;
      function recordComparison(after) {
        next.afterCaptured = true;
        writeChangeDoc(root, {
          date, turnId, prompt: state.prompt ?? '', changedFiles, inferredFiles, before: beforeCapture, after,
        });
      }
      function removeIncompleteCapture() {
        if (!next.afterCaptured && !existsSync(metaPath)) {
          removeAutoCaptures(root, 'Stop', captureDir);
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
        persistState();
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
      removeAutoCaptures(root, 'Stop', captureDir);
      next.captureDir = null;
    }
    return closeTurn();
  } finally {
    removeSignalListener();
  }
}
