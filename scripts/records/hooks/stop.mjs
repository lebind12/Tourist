import { readFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { hasDevlogEntry } from '../lib/devlog.mjs';
import { localDate } from '../lib/paths.mjs';
import { diffSnapshots } from '../lib/snapshot.mjs';
import { lastTurnResponse } from '../lib/transcript.mjs';
import { allocateTurnId, clearTurn, loadTurn, saveTurn } from '../lib/turn.mjs';
import { quietSnapshot, runHook } from './user-prompt-submit.mjs';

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

async function readResponse(path) {
  if (typeof path !== 'string' || !path) throw new Error('Missing transcript_path');
  for (let retries = 0; retries <= 3; retries += 1) {
    try {
      if (endsWithAssistantText(path)) break;
    } catch (error) {
      if (error.code !== 'ENOENT' || retries === 3) throw error;
    }
    if (retries < 3) await setTimeout(200);
  }

  const response = lastTurnResponse(path);
  if (!response) throw new Error('No assistant text found in transcript');
  return response;
}

await runHook('Stop', async (root, { session_id, transcript_path, stop_hook_active }) => {
  const state = loadTurn(root, session_id);
  if (!state?.responseLogged) {
    const response = await readResponse(transcript_path);
    const { appendResponse } = await import('../lib/conversation.mjs');
    if (!state) {
      const date = localDate(new Date());
      const turnId = allocateTurnId(root, date);
      appendResponse(root, date, turnId, response, '프롬프트 기록 없음');
      return;
    }
    appendResponse(root, state.date, state.turnId, response);
  }

  const { date, turnId, snapshot } = state;
  const changedFiles = snapshot ? diffSnapshots(snapshot, quietSnapshot(root)) : [];
  if (changedFiles.length && !stop_hook_active && !state.responseLogged && !hasDevlogEntry(root, date, turnId)) {
    saveTurn(root, session_id, { ...state, responseLogged: true });
    const files = changedFiles.slice(0, 10).join(', ');
    const reason = `이번 대화(${turnId})에서 코드가 바뀌었습니다(${files}). docs/devlog/${date}.md에 '## ${turnId}' 항목으로 요청 요약, 한 일, 결정과 이유, 결과를 쓰고 끝내세요.`;
    process.stdout.write(`${JSON.stringify({ decision: 'block', reason })}\n`);
    return;
  }
  clearTurn(root, session_id);
});
