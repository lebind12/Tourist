import { readFileSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { postToolUseHook } from '../hooks/post-tool-use.mjs';
import { preToolUseHook } from '../hooks/pre-tool-use.mjs';
import { stopHook } from '../hooks/stop.mjs';
import { userPromptSubmitHook } from '../hooks/user-prompt-submit.mjs';
import { activeTurnForCaller, beginTurn, currentTurn, finishTurn, touchFiles } from './flow.mjs';
import { runHook } from './hook.mjs';
import { saveShellSnapshot, shellChanges } from './shell-edits.mjs';

const claudeHooks = {
  UserPromptSubmit: userPromptSubmitHook,
  PreToolUse: preToolUseHook,
  PostToolUse: postToolUseHook,
  PostToolUseFailure: postToolUseHook,
  Stop: stopHook,
};

async function startAgentTurn(root, sessionId, agent, model, prompt) {
  await beginTurn({
    root, sessionId, agent, tracksEdits: true,
    model: typeof model === 'string' ? model : undefined,
    prompt: typeof prompt === 'string' ? prompt : null,
  }, { deduplicatePrompt: agent === 'antigravity' });
}

async function stopAgentTurn(turn, response, stopActive, decision, shellStillRunning = false) {
  const result = await finishTurn({
    ...turn, response: typeof response === 'string' ? response : null, stopActive: stopActive === true,
  }, {
    shellStillRunning,
    onInterrupted({ block, reason }) {
      if (block) writeSync(1, JSON.stringify({ decision, reason }) + '\n');
      else if (decision === 'continue') writeSync(1, '{"decision":""}\n');
    },
  });
  if (result.block) return { decision, reason: result.reason };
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
  const { tool_name, session_id: sessionId, tool_use_id: toolUseId, tool_input, cwd } = input;
  if (tool_name === 'Bash') {
    recordShellEdit(event, {
      root, sessionId, toolUseId, runInBackground: tool_input?.run_in_background === true,
    });
  } else if (tool_name === 'apply_patch' && event === 'PostToolUse' && typeof tool_input?.command === 'string') {
    const lines = tool_input.command.trimEnd().split(/\r?\n/);
    if (lines[0] !== '*** Begin Patch' || lines.at(-1) !== '*** End Patch') return;
    const paths = [];
    for (const line of lines) {
      const header = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/.exec(line);
      if (header) paths.push(resolve(cwd || root, header[1]));
    }
    touchFiles({ root, sessionId, paths });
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
      await startAgentTurn(root, sessionId, 'antigravity', input.modelName, input.lastUserInput);
      break;
    case 'PreToolUse':
    case 'PostToolUse':
      if (toolCall?.name === 'run_command') {
        recordShellEdit(event, { ...turn, toolUseId: toolCall.id, mayRunInBackground: true });
      }
      if (event === 'PostToolUse') {
        const path = toolCall?.args?.Path;
        if (antigravityEditTools.has(toolCall?.name) && !input.error && typeof path === 'string' && path) {
          touchFiles({ ...turn, paths: [resolve(input.cwd || root, path)] });
        }
      }
      break;
    case 'Stop': {
      const stopActive = input.continuationActive === true || input.terminationReason !== 'NO_TOOL_CALL';
      return stopAgentTurn(turn, null, stopActive, 'continue', input.fullyIdle === false);
    }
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

export async function run(root, [command, ...args]) {
  if (command === 'hook') {
    const [agent, event] = args;
    if (args.length === 2) {
      if (agent === 'antigravity' && antigravityEvents.has(event)) {
        return antigravityHook(root, event);
      }
      const hooks = agent === 'claude' ? claudeHooks : agent === 'codex' ? codexHooks : null;
      if (hooks && Object.hasOwn(hooks, event)) {
        return runHook(event, hooks[event], root);
      }
    }
    throw new Error('Unsupported agent or hook event');
  }
  if (!Object.hasOwn(optionsByCommand, command)) throw new Error('Unknown record command');
  const { values, positionals } = parseArgs({
    args, options: optionsByCommand[command], allowPositionals: command === 'touch',
  });
  const orcaSessionId = process.env.ORCA_AGENT_SESSION_ID;
  const sessionId = values.session ?? orcaSessionId;
  if (command === 'current') {
    const explicitTurn = sessionId ? currentTurn({ root, sessionId }) : null;
    const turnId = explicitTurn ?? (values.session === undefined ? activeTurnForCaller({ root, orcaSessionId }) : null);
    if (turnId === undefined && !sessionId) throw new Error('Missing session ID (--session or ORCA_AGENT_SESSION_ID)');
    writeSync(1, `${turnId ?? ''}\n`);
    return;
  }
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
  }
}
