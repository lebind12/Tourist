import { readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { hasDevlogEntry } from '../lib/devlog.mjs';
import { logHookError, runHook } from '../lib/hook.mjs';
import { localDate } from '../lib/paths.mjs';
import { diffSnapshots, snapshot } from '../lib/snapshot.mjs';
import { turnResponse } from '../lib/transcript.mjs';
import { allocateTurnId, clearTurn, loadTurn, saveTurn } from '../lib/turn.mjs';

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

  const afterLine = state?.responseLine;
  const response = turnResponse(path, { promptCount: state?.promptCount, afterLine });
  if (!response.text && afterLine === undefined) throw new Error('No assistant text found in transcript');
  return response;
}

async function recordResponse(root, transcriptPath, state) {
  const { text, lastLine } = await readResponse(transcriptPath, state);
  if (!text) return;

  const { appendResponse, appendContinuedResponse } = await import('../lib/conversation.mjs');
  if (!state) {
    const date = localDate(new Date());
    const turnId = allocateTurnId(root, date);
    appendResponse(root, date, turnId, text, '프롬프트 기록 없음');
  } else if (state.responseLine === undefined) {
    appendResponse(root, state.date, state.turnId, text);
  } else {
    appendContinuedResponse(root, state.date, state.turnId, text);
  }
  return lastLine;
}

await runHook('Stop', async (root, { session_id, transcript_path, stop_hook_active }) => {
  const state = loadTurn(root, session_id);
  let responseLine;
  try {
    responseLine = await recordResponse(root, transcript_path, state);
  } catch (error) {
    logHookError(root, 'Stop', error);
  }
  if (!state) return;
  if (stop_hook_active || state.blocked || state.responseLogged) {
    clearTurn(root, session_id);
    return;
  }

  const { date, turnId, snapshot: before } = state;
  const changedFiles = before ? diffSnapshots(before, snapshot(root)) : [];
  if (changedFiles.length && !hasDevlogEntry(root, date, turnId)) {
    saveTurn(root, session_id, { ...state, blocked: true, responseLine });
    const files = changedFiles.slice(0, 10).join(', ');
    const reason = `이번 대화(${turnId})에서 코드가 바뀌었습니다(${files}). docs/devlog/${date}.md에 '## ${turnId}' 항목으로 요청 요약, 한 일, 결정과 이유, 결과를 쓰고 끝내세요.`;
    process.stdout.write(`${JSON.stringify({ decision: 'block', reason })}\n`);
    return;
  }
  clearTurn(root, session_id);
});
