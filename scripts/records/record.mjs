import { readFileSync, writeSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { postToolUseHook } from './hooks/post-tool-use.mjs';
import { preToolUseHook } from './hooks/pre-tool-use.mjs';
import { stopHook } from './hooks/stop.mjs';
import { userPromptSubmitHook } from './hooks/user-prompt-submit.mjs';
import { beginTurn, currentTurn, finishTurn, touchFiles } from './lib/flow.mjs';
import { logHookError, runHook } from './lib/hook.mjs';
import { repoRoot } from './lib/paths.mjs';

const claudeHooks = {
  UserPromptSubmit: userPromptSubmitHook,
  PreToolUse: preToolUseHook,
  PostToolUse: postToolUseHook,
  PostToolUseFailure: postToolUseHook,
  Stop: stopHook,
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

async function run(root, [command, ...args]) {
  if (command === 'hook') {
    const [agent, event] = args;
    if (args.length !== 2 || agent !== 'claude' || !Object.hasOwn(claudeHooks, event)) {
      throw new Error('Unsupported agent or hook event');
    }
    await runHook(event, claudeHooks[event], root);
    return;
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
