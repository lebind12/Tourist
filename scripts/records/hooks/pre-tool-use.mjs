import { isHookEntry, runHook } from '../lib/hook.mjs';
import { saveShellSnapshot } from '../lib/shell-edits.mjs';

export function preToolUseHook(root, { session_id, tool_name, tool_use_id, tool_input }) {
  if (tool_name !== 'Bash') return;
  saveShellSnapshot({
    root, sessionId: session_id, toolUseId: tool_use_id, runInBackground: tool_input?.run_in_background === true,
  });
}

if (isHookEntry(import.meta.url)) {
  await runHook('PreToolUse', preToolUseHook);
}
