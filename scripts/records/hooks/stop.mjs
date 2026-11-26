import { existsSync, readFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { hasDevlogEntry } from '../lib/devlog.mjs';
import { logHookError, removeCaptureDir, runHook } from '../lib/hook.mjs';
import { localDate, repoRoot } from '../lib/paths.mjs';
import { diffSnapshots, snapshot } from '../lib/snapshot.mjs';
import { turnResponse } from '../lib/transcript.mjs';
import { allocateTurnId, loadTurn, saveTurn } from '../lib/turn.mjs';

function endsWithAssistantText(path) {
  const source = readFileSync(path, 'utf8').trimEnd();
  try {
    const entry = JSON.parse(source.slice(source.lastIndexOf('\n') + 1));
    const content = entry?.message?.content;
    return entry?.type === 'assistant' && !entry.isSidechain && Array.isArray(content) &&
      content.some((block) => block?.type === 'text' && typeof block.text === 'string');
  } catch (error) {
    if (error instanceof SyntaxError) return false;
    throw error;
  }
}

async function readResponse(path, state) {
  if (typeof path !== 'string' || !path) throw new Error('Missing transcript_path');
  for (let retries = 0; retries <= 3; retries += 1) {
    try {
      if (endsWithAssistantText(path)) break;
    } catch (error) {
      if (error.code !== 'ENOENT' || retries === 3) throw error;
    }
    if (retries < 3) await setTimeout(200);
  }

  // startLine counts prior rows; responseLine is the index of the last recorded row.
  const startLine = state?.responseLine == null ? state?.startLine : state.responseLine + 1;
  const response = turnResponse(path, startLine);
  if (!response.text && state?.responseLine == null) throw new Error('No assistant text found in transcript');
  return response;
}

async function recordResponse(root, sessionId, transcriptPath, state, withoutPrompt) {
  const { text, lastLine } = await readResponse(transcriptPath, state);
  if (!text) return;

  const { appendResponse, appendContinuedResponse } = await import('../lib/conversation.mjs');
  if (withoutPrompt) {
    const now = new Date();
    const date = localDate(now);
    const turnId = allocateTurnId(root, date);
    appendResponse(root, date, turnId, text, '프롬프트 기록 없음');
    saveTurn(root, sessionId, {
      turnId, date, startedAt: now.toISOString(), snapshot: null, captureDir: null,
      finished: true, responseLine: lastLine,
    });
    logHookError(root, 'Stop', `${turnId}: No baseline snapshot; change detection skipped`);
  } else if (state.responseLine == null) {
    appendResponse(root, state.date, state.turnId, text);
  } else {
    appendContinuedResponse(root, state.date, state.turnId, text);
  }
  return lastLine;
}

let finishInterruptedStop;
process.on('SIGTERM', () => {
  try {
    finishInterruptedStop?.();
  } catch (error) {
    logHookError(repoRoot(), 'Stop', error);
  }
  logHookError(repoRoot(), 'Stop', 'SIGTERM');
  process.exit(0);
});

async function captureAfter(root, state, changedFiles) {
  const { captureDir, turnId, date, prompt = '' } = state;
  const before = JSON.parse(readFileSync(join(captureDir, 'before/meta.json'), 'utf8'));
  const [{ runCapture }, { writeChangeDoc }] = await Promise.all([
    import('../../capture/capture.mjs'),
    import('../lib/changes.mjs'),
  ]);
  const after = await runCapture({
    root, targetsPath: join(root, 'scripts/capture/targets.yaml'),
    outDir: join(captureDir, 'after'), autoOnly: true, deadlineMs: 120_000,
  });
  state.afterCaptured = true;
  writeChangeDoc(root, { date, turnId, prompt, changedFiles, before, after });
}

await runHook('Stop', async (root, { session_id, transcript_path, stop_hook_active }) => {
  const state = loadTurn(root, session_id);
  if (stop_hook_active && !state) return;
  const withoutPrompt = !state || (state.finished && !stop_hook_active);

  let responseLine = state?.responseLine;
  try {
    responseLine = (await recordResponse(root, session_id, transcript_path, state, withoutPrompt)) ?? responseLine;
  } catch (error) {
    logHookError(root, 'Stop', error);
  }
  if (withoutPrompt) return;

  const next = { ...state, responseLine };
  const { date, turnId, snapshot: before, captureDir, blockedChangedFiles } = next;
  const needsDevlogCheck = !stop_hook_active && !state.blocked && !state.responseLogged;
  const needsCapture = captureDir && !state.finished && !state.afterCaptured;
  const changedFiles = before && (needsCapture || needsDevlogCheck || blockedChangedFiles)
    ? diffSnapshots(before, snapshot(root))
    : [];
  if (blockedChangedFiles) {
    if (!isDeepStrictEqual(blockedChangedFiles, changedFiles)) {
      logHookError(root, 'Stop', `${turnId}: 변경 파일 목록이 첫 Stop 이후 달라짐 ${JSON.stringify(changedFiles)}`);
    }
    delete next.blockedChangedFiles;
  }

  function finishStop(interrupted = false) {
    let decision;
    if (needsDevlogCheck && changedFiles.length) {
      try {
        if (!hasDevlogEntry(root, date, turnId)) {
          const files = changedFiles.slice(0, 10).join(', ');
          const reason = `이번 대화(${turnId})에서 코드가 바뀌었습니다(${files}). docs/devlog/${date}.md에 '## ${turnId}' 항목으로 요청 요약, 한 일, 결정과 이유, 결과를 쓰고 끝내세요.`;
          decision = { decision: 'block', reason };
          next.blocked = true;
          next.blockedChangedFiles = changedFiles;
        }
      } catch (error) {
        logHookError(root, 'Stop', error);
      }
    }
    next.finished = interrupted || !decision;
    if (!state.finished || responseLine !== state.responseLine || blockedChangedFiles) {
      saveTurn(root, session_id, next);
    }
    if (decision) writeSync(1, `${JSON.stringify(decision)}\n`);
  }

  if (needsCapture) {
    if (changedFiles.length) {
      function removeIncompleteCapture() {
        if (!next.afterCaptured && !existsSync(join(captureDir, 'after/meta.json'))) {
          removeCaptureDir(root, 'Stop', captureDir);
          next.captureDir = null;
        }
      }

      try {
        saveTurn(root, session_id, next);
        finishInterruptedStop = () => {
          removeIncompleteCapture();
          finishStop(true);
        };
        await captureAfter(root, next, changedFiles);
      } catch (error) {
        logHookError(root, 'Stop', error);
        removeIncompleteCapture();
      } finally {
        finishInterruptedStop = undefined;
      }
    } else {
      removeCaptureDir(root, 'Stop', captureDir);
      next.captureDir = null;
    }
  }
  finishStop();
});
