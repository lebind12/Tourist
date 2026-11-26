import { beginTurn } from '../lib/flow.mjs';
import { isHookEntry, runHook } from '../lib/hook.mjs';
import { transcriptLineCount } from '../lib/transcript.mjs';

export async function userPromptSubmitHook(root, { session_id, prompt, model, transcript_path }) {
  if (typeof prompt !== 'string') throw new Error('Missing prompt');
  await beginTurn({
    root, sessionId: session_id, agent: 'claude', model: typeof model === 'string' ? model : undefined,
    prompt, tracksEdits: true,
  }, { getStartLine: () => transcriptLineCount(transcript_path) });
}

if (isHookEntry(import.meta.url)) {
  await runHook('UserPromptSubmit', userPromptSubmitHook);
}
