import { pathToFileURL } from 'node:url';
import { touchFiles } from '../lib/flow.mjs';
import { runHook } from '../lib/hook.mjs';
import { shellChanges } from '../lib/shell-edits.mjs';

const editTools = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

export function postToolUseHook(root, { session_id, tool_name, tool_use_id, tool_input }) {
  if (tool_name === 'Bash') {
    const changes = shellChanges({ root, sessionId: session_id, toolUseId: tool_use_id });
    if (changes) {
      touchFiles({ root, sessionId: session_id, paths: changes.paths }, { shellTurnId: changes.turnId });
    }
    return;
  }
  if (!editTools.has(tool_name)) return;
  const path = tool_name === 'NotebookEdit' ? tool_input?.notebook_path : tool_input?.file_path;
  if (typeof path === 'string') touchFiles({ root, sessionId: session_id, paths: [path] });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await runHook('PostToolUse', postToolUseHook);
}
