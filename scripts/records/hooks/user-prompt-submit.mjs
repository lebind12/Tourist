import { runHook } from '../lib/hook.mjs';
import { localDate, localTime } from '../lib/paths.mjs';
import { snapshot } from '../lib/snapshot.mjs';
import { transcriptLineCount } from '../lib/transcript.mjs';
import { allocateTurnId, loadTurn, saveTurn } from '../lib/turn.mjs';

const maxOpenTurnAge = 6 * 60 * 60 * 1000;
const now = new Date();
await runHook('UserPromptSubmit', async (root, { session_id, prompt, transcript_path }) => {
  if (typeof prompt !== 'string') throw new Error('Missing prompt');

  const { appendAbandonedTurn, appendAdditionalPrompt, appendPrompt } = await import('../lib/conversation.mjs');
  const date = localDate(now);
  const state = loadTurn(root, session_id);
  if (state && !state.finished) {
    const expired = state.date !== date || now.getTime() - Date.parse(state.startedAt) > maxOpenTurnAge;
    if (!expired) {
      appendAdditionalPrompt(root, state.date, state.turnId, prompt);
      return;
    }
    appendAbandonedTurn(root, state.date, state.turnId);
  }

  const startLine = transcriptLineCount(transcript_path);
  const turnId = allocateTurnId(root, date);
  appendPrompt(root, date, turnId, localTime(now), prompt);
  saveTurn(root, session_id, {
    turnId,
    date,
    startedAt: now.toISOString(),
    snapshot: snapshot(root),
    captureDir: null,
    startLine,
  });
});
