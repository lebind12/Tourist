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

async function stopAgentTurn(turn, response, stopActive) {
  const result = await finishTurn({
    ...turn, response: typeof response === 'string' ? response : null, stopActive: stopActive === true,
  }, {
    onInterrupted({ block, reason }) {
      if (block) writeSync(1, JSON.stringify({ decision: 'block', reason }) + '\n');
    },
  });
  if (result.block) return { decision: 'block', reason: result.reason };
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
  async UserPromptSubmit(root, input) {
    await beginTurn({
      root, sessionId: input.session_id, agent: 'codex', tracksEdits: true,
      model: typeof input.model === 'string' ? input.model : undefined,
      prompt: typeof input.prompt === 'string' ? input.prompt : null,
    });
  },
  PreToolUse: (root, input) => codexTool('PreToolUse', root, input),
  PostToolUse: (root, input) => codexTool('PostToolUse', root, input),
  Stop: (root, input) => stopAgentTurn(
    { root, sessionId: input.session_id }, input.last_assistant_message, input.stop_hook_active,
  ),
};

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
