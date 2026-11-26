import { runHook } from '../lib/hook.mjs';
import { localDate, localTime } from '../lib/paths.mjs';
import { snapshot } from '../lib/snapshot.mjs';
import { allocateTurnId, loadTurn, saveTurn } from '../lib/turn.mjs';

const now = new Date();
await runHook('UserPromptSubmit', async (root, { session_id, prompt }) => {
  if (typeof prompt !== 'string') throw new Error('Missing prompt');

  const { appendAdditionalPrompt, appendPrompt } = await import('../lib/conversation.mjs');
  const state = loadTurn(root, session_id);
  if (state) {
    appendAdditionalPrompt(root, state.date, state.turnId, prompt);
    saveTurn(root, session_id, { ...state, promptCount: (state.promptCount ?? 1) + 1 });
    return;
  }

  const date = localDate(now);
  const turnId = allocateTurnId(root, date);
  appendPrompt(root, date, turnId, localTime(now), prompt);
  saveTurn(root, session_id, {
    turnId,
    date,
    startedAt: now.toISOString(),
    snapshot: snapshot(root),
    captureDir: null,
    promptCount: 1,
  });
});
