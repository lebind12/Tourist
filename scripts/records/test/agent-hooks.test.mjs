import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../record.mjs', import.meta.url));

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'records-agent-hooks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet'], { cwd: root });

  function run(args, input) {
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: root, env: { ...process.env, RECORDS_ROOT: root }, input, encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    return result.stdout;
  }

  function write(path, text) {
    writeFileSync(join(root, path), text);
  }

  function devlog(id) {
    mkdirSync(join(root, 'docs/devlog'), { recursive: true });
    write(`docs/devlog/${id.slice(0, 10)}.md`, `## ${id}\n\n기록 완료\n`);
  }

  function conversation(id) {
    return readFileSync(join(root, 'docs/conversations', `${id.slice(0, 10)}.md`), 'utf8');
  }

  return { root, run, write, devlog, conversation };
}

function fixture(agent, event, suffix = '') {
  const url = new URL(`./fixtures/hooks/${agent}-${event}${suffix}.json`, import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}

function agentHooks(repo, agent, session) {
  return (event, suffix = '', overrides = {}) => {
    const input = { ...fixture(agent, event, suffix), ...overrides };
    assert.equal(input.session_id ?? input.conversationId, session);
    return repo.run(['hook', agent, event], JSON.stringify(input));
  };
}

const agents = {
  codex: {
    session: 'codex-fixture-session',
    start: 'UserPromptSubmit',
    shellSuffix: '-Bash',
    done: '',
    decision: 'block',
    continuation: { stop_hook_active: true, last_assistant_message: 'devlog done' },
    response: 'probe done',
  },
  antigravity: {
    session: 'antigravity-fixture-session',
    start: 'PreInvocation',
    shellSuffix: '-run_command',
    done: '{"decision":""}\n',
    decision: 'continue',
    continuation: { continuationActive: true, executionNum: 1 },
  },
};

function edit(repo, hook, path, suffix) {
  assert.equal(hook('PreToolUse', suffix), '');
  repo.write(path, 'edited by the tool');
  hook('PostToolUse', suffix);
}

for (const [agent, config] of Object.entries(agents)) {
  const { session, start, shellSuffix, done, decision, continuation, response } = config;
  test(`${agent}: 시작 → 편집 → 종료가 한 대화로 기록되고 제목에 에이전트가 들어간다`, (t) => {
    const repo = setup(t);
    const hook = agentHooks(repo, agent, session);
    hook(start);
    const id = repo.run(['current', '--session', session]).trim();
    assert.match(id, /^\d{4}-\d{2}-\d{2}-T001$/);
    edit(repo, hook, 'shell-probe.txt', shellSuffix);
    repo.devlog(id);
    assert.equal(hook('Stop'), done);
    assert.equal(repo.run(['current', '--session', session]), '\n');
    const doc = repo.conversation(id);
    assert.match(doc, new RegExp(`^## ${id} · \\d{2}:\\d{2} · ${agent}\\([^)]+\\)$`, 'm'));
    assert.equal(doc.match(/^## /gm).length, 1);
    assert.match(doc, /### 사용자\n[^]*shell-probe/);
    if (response) assert.match(doc, new RegExp(`### 응답\\n[^]*${response}`));
  });

  test(`${agent}: 편집 후 일지가 없으면 막거나 이유를 남긴다`, (t) => {
    const repo = setup(t);
    const hook = agentHooks(repo, agent, session);
    hook(start);
    edit(repo, hook, 'shell-probe.txt', shellSuffix);
    if (agent === 'codex') {
      edit(repo, hook, 'patch-probe.txt', '-apply_patch');
    } else {
      const { toolCall } = fixture(agent, 'PostToolUse', '-write_file');
      toolCall.args.Path = join(repo.root, 'patch-probe.txt');
      repo.write('patch-probe.txt', toolCall.args.Content);
      assert.equal(hook('PostToolUse', '-write_file', { toolCall }), '{}\n');
    }
    const result = JSON.parse(hook('Stop'));
    assert.equal(result.decision, decision);
    assert.match(result.reason, /shell-probe\.txt/);
    assert.match(result.reason, /patch-probe\.txt/);
    const id = repo.run(['current', '--session', session]).trim();
    assert.match(result.reason, new RegExp(`## ${id}`));
    assert.equal(hook('Stop', '', continuation), done);
    assert.equal(repo.run(['current', '--session', session]), '\n');
  });
}

test('antigravity: PreInvocation이 한 대화에서 여러 번 와도 대화는 하나다', (t) => {
  const repo = setup(t);
  const { session, start, done } = agents.antigravity;
  const hook = agentHooks(repo, 'antigravity', session);
  hook(start);
  const id = repo.run(['current', '--session', session]).trim();
  assert.match(id, /-T001$/);
  hook(start, '', { invocationNum: 1, initialNumSteps: 3 });
  assert.equal(repo.run(['current', '--session', session]), `${id}\n`);
  assert.equal(hook('Stop'), done);
  const doc = repo.conversation(id);
  assert.equal(doc.match(/^## /gm).length, 1);
  assert.equal(doc.match(/^### 사용자/gm).length, 1);
});

test('dsh: 규칙 기반 start → touch → end는 한 대화를 기록하고 누락 이유를 알린다', (t) => {
  const repo = setup(t);
  const { session_id: sessionId, prompt } = fixture('dsh', 'UserPromptSubmit');
  const session = ['--session', sessionId];
  const { tool_input: { command } } = fixture('dsh', 'PostToolUse');
  const id = repo.run(['start', '--agent', 'dsh', ...session, '--tracks-edits', '--prompt-stdin'],
    prompt).trim();
  assert.match(id, /-T001$/);
  execFileSync('sh', ['-c', command], { cwd: repo.root });
  repo.run(['touch', ...session, 'shell-probe.txt']);
  const reason = repo.run(['end', ...session]);
  assert.match(reason, /shell-probe\.txt/);
  assert.ok(reason.includes(`## ${id}`));
  repo.devlog(id);
  assert.equal(repo.run(['end', ...session]), '');
  assert.equal(repo.run(['current', ...session]), '\n');
  const doc = repo.conversation(id);
  assert.match(doc, new RegExp(`^## ${id} · \\d{2}:\\d{2} · dsh$`, 'm'));
  assert.equal(doc.match(/^## /gm).length, 1);
});
