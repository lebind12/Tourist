import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { logHookError, removeCaptureDir, runHook } from '../lib/hook.mjs';
import { localDate, localTime, repoRoot } from '../lib/paths.mjs';
import { redact } from '../lib/redact.mjs';
import { snapshot } from '../lib/snapshot.mjs';
import { transcriptLineCount } from '../lib/transcript.mjs';
import { allocateTurnId, loadTurn, saveTurn } from '../lib/turn.mjs';

const maxOpenTurnAge = 6 * 60 * 60 * 1000;
const now = new Date();
let saveInterruptedBaseline;
process.on('SIGTERM', () => {
  try {
    saveInterruptedBaseline?.();
  } catch (error) {
    logHookError(repoRoot(), 'UserPromptSubmit', error);
  }
  logHookError(repoRoot(), 'UserPromptSubmit', 'SIGTERM');
  process.exit(0);
});

await runHook('UserPromptSubmit', async (root, { session_id, prompt, transcript_path }) => {
  if (typeof prompt !== 'string') throw new Error('Missing prompt');

  const { appendAbandonedTurn, appendAdditionalPrompt, appendPrompt } = await import('../lib/conversation.mjs');
  const date = localDate(now);
  const state = loadTurn(root, session_id);
  if (state && !state.finished) {
    const expired = now.getTime() - Date.parse(state.startedAt) > maxOpenTurnAge;
    if (!expired) {
      appendAdditionalPrompt(root, state.date, state.turnId, prompt);
      return;
    }
    appendAbandonedTurn(root, state.date, state.turnId);
    removeCaptureDir(root, 'UserPromptSubmit', state.captureDir);
  }

  const startLine = transcriptLineCount(transcript_path);
  const turnId = allocateTurnId(root, date);
  appendPrompt(root, date, turnId, localTime(now), prompt);
  const next = {
    turnId,
    date,
    startedAt: now.toISOString(),
    snapshot: null,
    captureDir: null,
    startLine,
    prompt: redact(prompt),
  };

  function saveBaseline() {
    try {
      next.snapshot = snapshot(root);
    } finally {
      saveTurn(root, session_id, next);
    }
  }

  saveInterruptedBaseline = saveBaseline;
  try {
    const targetsPath = join(root, 'scripts/capture/targets.yaml');
    if (!existsSync(targetsPath)) return;
    const { loadTargets, runCapture } = await import('../../capture/capture.mjs');
    const { targets, configError } = loadTargets(targetsPath);
    if (configError) throw new Error(configError);
    if (!targets.some(({ target }) => target?.auto === true)) return;

    next.captureDir = join(root, 'docs/assets/captures', date, turnId.slice(date.length + 1));
    saveTurn(root, session_id, next);
    await runCapture({
      root, targetsPath, outDir: join(next.captureDir, 'before'), autoOnly: true, deadlineMs: 40_000,
    });
  } finally {
    saveInterruptedBaseline = undefined;
    saveBaseline();
  }
});
