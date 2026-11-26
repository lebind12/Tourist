import { readFileSync, writeSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { finishTurn } from '../lib/flow.mjs';
import { runHook } from '../lib/hook.mjs';
import { turnResponse } from '../lib/transcript.mjs';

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

function writeDecision({ block, reason }) {
  if (block) writeSync(1, JSON.stringify({ decision: 'block', reason }) + '\n');
}

export async function stopHook(root, { session_id, transcript_path, stop_hook_active }) {
  const result = await finishTurn({
    root, sessionId: session_id, response: null, stopActive: stop_hook_active,
  }, {
    readTranscript: (state) => readResponse(transcript_path, state),
    onInterrupted: writeDecision,
  });
  writeDecision(result);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await runHook('Stop', stopHook);
}
