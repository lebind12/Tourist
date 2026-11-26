import { pathToFileURL } from 'node:url';
import { runHook } from '../lib/hook.mjs';
import { saveShellSnapshot } from '../lib/shell-edits.mjs';

export function preToolUseHook(root, { session_id, tool_name, tool_use_id }) {
  if (tool_name === 'Bash') saveShellSnapshot({ root, sessionId: session_id, toolUseId: tool_use_id });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await runHook('PreToolUse', preToolUseHook);
}
