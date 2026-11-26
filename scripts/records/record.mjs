import { readFileSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { postToolUseHook } from './hooks/post-tool-use.mjs';
import { preToolUseHook } from './hooks/pre-tool-use.mjs';
import { stopHook } from './hooks/stop.mjs';
import { userPromptSubmitHook } from './hooks/user-prompt-submit.mjs';
import { beginTurn, currentTurn, finishTurn, touchFiles } from './lib/flow.mjs';
import { logHookError, runHook } from './lib/hook.mjs';
import { repoRoot } from './lib/paths.mjs';
import { saveShellSnapshot, shellChanges } from './lib/shell-edits.mjs';

const claudeHooks = {
  UserPromptSubmit: userPromptSubmitHook,
  PreToolUse: preToolUseHook,
  PostToolUse: postToolUseHook,
  PostToolUseFailure: postToolUseHook,
  Stop: stopHook,
};

function startAgentTurn(root, sessionId, agent, model, prompt) {
  return beginTurn({
    root, sessionId, agent, tracksEdits: true,
    model: typeof model === 'string' ? model : undefined,
    prompt: typeof prompt === 'string' ? prompt : null,
  });
}

function jsonOutput(value) {
  writeSync(1, JSON.stringify(value) + '\n');
}

async function stopAgentTurn(turn, response, stopActive, decision, idleOutput) {
  function writeDecision({ block, reason }) {
    if (block) jsonOutput({ decision, reason });
    else if (idleOutput) jsonOutput(idleOutput);
  }
  writeDecision(await finishTurn({
    ...turn, response: typeof response === 'string' ? response : null, stopActive: stopActive === true,
  }, { onInterrupted: writeDecision }));
}

function recordShellEdit(event, tool) {
  if (event === 'PreToolUse') {
    saveShellSnapshot(tool);
    return;
  }
  const changes = shellChanges(tool);
  if (changes) {
    touchFiles({
      root: tool.root, sessionId: tool.sessionId, paths: changes.paths,
    }, { shellTurnId: changes.turnId });
  }
}

function codexTool(event, root, input) {
  if (input.tool_name === 'Bash' || input.tool_name === 'apply_patch') {
    recordShellEdit(event, {
      root, sessionId: input.session_id, toolUseId: input.tool_use_id,
      runInBackground: input.tool_input?.run_in_background === true,
    });
  } else if (event === 'PostToolUse') {
    postToolUseHook(root, input);
  }
}

const codexHooks = {
  UserPromptSubmit: (root, input) =>
    startAgentTurn(root, input.session_id, 'codex', input.model, input.prompt),
  PreToolUse: (root, input) => codexTool('PreToolUse', root, input),
  PostToolUse: (root, input) => codexTool('PostToolUse', root, input),
  Stop: (root, input) => stopAgentTurn(
    { root, sessionId: input.session_id }, input.last_assistant_message, input.stop_hook_active, 'block',
  ),
};

const antigravityEvents = new Set(['PreInvocation', 'PreToolUse', 'PostToolUse', 'Stop']);
const antigravityEditTools = new Set(['write_file', 'edit_file']);

async function antigravityHook(root, event) {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const { conversationId: sessionId, toolCall } = input;
  if (typeof sessionId !== 'string' || !sessionId) throw new Error('Missing conversationId');
  const turn = { root, sessionId };

  switch (event) {
    case 'PreInvocation':
      if (!currentTurn(turn)) {
        await startAgentTurn(root, sessionId, 'antigravity', input.modelName, input.lastUserInput);
      }
      jsonOutput({});
      break;
    case 'PreToolUse':
    case 'PostToolUse':
      if (toolCall?.name === 'run_command') {
        recordShellEdit(event, { ...turn, toolUseId: toolCall.id });
      }
      if (event === 'PostToolUse') {
        const path = toolCall?.args?.Path;
        if (antigravityEditTools.has(toolCall?.name) && !input.error && typeof path === 'string' && path) {
          touchFiles({ ...turn, paths: [resolve(input.cwd || root, path)] });
        }
        jsonOutput({});
      }
      break;
    case 'Stop':
      await stopAgentTurn(turn, null, input.continuationActive, 'continue', { decision: '' });
      break;
  }
}

const session = { type: 'string' };
const optionsByCommand = {
  start: {
    session, agent: { type: 'string' }, model: { type: 'string' },
    'tracks-edits': { type: 'boolean' }, 'prompt-file': { type: 'string' },
    'prompt-stdin': { type: 'boolean' },
  },
  touch: { session },
  end: {
    session, 'response-file': { type: 'string' }, 'stop-active': { type: 'boolean' },
    format: { type: 'string', default: 'text' },
  },
  current: { session },
};

async function run(root, [command, ...args]) {
  if (command === 'hook') {
    const [agent, event] = args;
    if (args.length === 2) {
      if (agent === 'antigravity' && antigravityEvents.has(event)) {
        await antigravityHook(root, event);
        return;
      }
      const hooks = agent === 'claude' ? claudeHooks : agent === 'codex' ? codexHooks : null;
      if (hooks && Object.hasOwn(hooks, event)) {
        await runHook(event, hooks[event], root);
        return;
      }
    }
    throw new Error('Unsupported agent or hook event');
  }
  if (!Object.hasOwn(optionsByCommand, command)) throw new Error('Unknown record command');
  const { values, positionals } = parseArgs({
    args, options: optionsByCommand[command], allowPositionals: command === 'touch',
  });
  const sessionId = values.session ?? process.env.ORCA_AGENT_SESSION_ID;
  if (!sessionId) throw new Error('Missing session ID (--session or ORCA_AGENT_SESSION_ID)');
  const turn = { root, sessionId };

  switch (command) {
    case 'start': {
      if (!values.agent?.trim()) throw new Error('Missing --agent');
      if (values['prompt-file'] !== undefined && values['prompt-stdin']) {
        throw new Error('Use either --prompt-file or --prompt-stdin');
      }
      const source = values['prompt-stdin'] ? 0 : values['prompt-file'];
      const prompt = source === undefined ? null : readFileSync(source, 'utf8');
      const { turnId } = await beginTurn({
        ...turn, agent: values.agent, model: values.model, prompt, tracksEdits: !!values['tracks-edits'],
      });
      writeSync(1, `${turnId}\n`);
      break;
    }
    case 'touch':
      if (!positionals.length) throw new Error('Missing file paths');
      touchFiles({ ...turn, paths: positionals });
      break;
    case 'end': {
      const { format } = values;
      if (format !== 'text' && format !== 'block-json') throw new Error('Invalid end format');
      const path = values['response-file'];
      const response = path === undefined ? null : readFileSync(path, 'utf8');
      function writeDecision({ block, reason }) {
        if (!block) return;
        const output = format === 'block-json'
          ? JSON.stringify({ decision: 'block', reason })
          : reason.replace(/[\r\n]+/g, ' ');
        writeSync(1, `${output}\n`);
      }
      writeDecision(await finishTurn({
        ...turn, response, stopActive: !!values['stop-active'],
      }, { onInterrupted: writeDecision }));
      break;
    }
    case 'current':
      writeSync(1, `${currentTurn(turn) ?? ''}\n`);
      break;
  }
}

const root = repoRoot();
try {
  await run(root, process.argv.slice(2));
} catch (error) {
  logHookError(root, 'record', error);
}
