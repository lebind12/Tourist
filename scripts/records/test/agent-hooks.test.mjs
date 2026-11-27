import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../record.mjs', import.meta.url));

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'records-agent-hooks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet'], { cwd: root });

  function run(args, input, orcaId) {
    const env = { ...process.env, RECORDS_ROOT: root };
    delete env.ORCA_AGENT_SESSION_ID;
    if (orcaId) env.ORCA_AGENT_SESSION_ID = orcaId;
    const result = spawnSync(process.execPath, [script, ...args], {
      cwd: root, env, input, encoding: 'utf8',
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

function agentHooks(repo, agent, session, orcaId) {
  return (event, suffix = '', overrides = {}) => {
    const input = { ...fixture(agent, event, suffix), ...overrides };
    assert.equal(input.session_id ?? input.conversationId, session);
    return repo.run(['hook', agent, event], JSON.stringify(input), orcaId);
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
    assert.equal(hook(start), agent === 'codex' ? '' : '{}\n');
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
      repo.write('patch-probe.txt', 'edited by the tool');
      hook('PostToolUse', '-apply_patch', { cwd: repo.root });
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

test('codex: 다른 세션의 셸과 겹쳐도 패치의 추가·이동·삭제를 직접 귀속한다', (t) => {
  const repo = setup(t);
  const agy = agentHooks(repo, 'antigravity', agents.antigravity.session);
  const codex = agentHooks(repo, 'codex', agents.codex.session);
  const cwd = join(repo.root, 'nested');
  mkdirSync(cwd);
  repo.write('nested/old name.txt', 'old');
  repo.write('nested/deleted.txt', 'old');
  agy('PreInvocation');
  codex('UserPromptSubmit');
  agy('PreToolUse', '-run_command');
  const tool_input = {
    command: [
      '*** Begin Patch',
      '*** Update File: old name.txt',
      '*** Move to: new name.txt',
      '@@',
      '-old',
      '+new',
      '*** Add File: added.txt',
      '+added',
      '*** Delete File: deleted.txt',
      '*** End Patch',
    ].join('\n'),
  };
  // The fixture supplies the same tool_use_id to both events on the old adapter.
  codex('PreToolUse', '-apply_patch', { cwd, tool_input });
  renameSync(join(cwd, 'old name.txt'), join(cwd, 'new name.txt'));
  repo.write('nested/new name.txt', 'new');
  repo.write('nested/added.txt', 'added');
  rmSync(join(cwd, 'deleted.txt'));
  codex('PostToolUse', '-apply_patch', { cwd, tool_input });
  agy('PostToolUse', '-run_command');
  const result = JSON.parse(codex('Stop'));
  assert.equal(result.decision, 'block');
  for (const file of ['added.txt', 'deleted.txt', 'new name.txt', 'old name.txt']) {
    assert.ok(result.reason.includes('nested/' + file), result.reason);
  }
  assert.equal(agy('Stop'), agents.antigravity.done);
});

for (const terminationReason of ['USER_CANCELED', 'ERROR', 'MAX_INVOCATIONS', 'MAX_TOKEN_BUDGET_EXCEEDED']) {
  test(`antigravity: ${terminationReason} 종료는 편집 후에도 연장하지 않는다`, (t) => {
    const repo = setup(t);
    const hook = agentHooks(repo, 'antigravity', agents.antigravity.session);
    hook('PreInvocation');
    edit(repo, hook, 'shell-probe.txt', '-run_command');
    assert.equal(hook('Stop', '', { terminationReason }), agents.antigravity.done);
    assert.equal(repo.run(['current', '--session', agents.antigravity.session]), '\n');
  });
}

test('antigravity: 비동기 셸의 늦은 편집을 단독 세션에서만 추론한다', (t) => {
  for (const hasPeer of [false, true]) {
    const repo = setup(t);
    const hook = agentHooks(repo, 'antigravity', agents.antigravity.session);
    hook('PreInvocation');
    if (hasPeer) agentHooks(repo, 'codex', agents.codex.session)('UserPromptSubmit');
    hook('PreToolUse', '-run_command');
    hook('PostToolUse', '-run_command-async');
    repo.write('late.txt', 'written after PostToolUse');
    const result = JSON.parse(hook('Stop', '-async'));
    assert.equal(result.decision, hasPeer ? '' : 'continue');
    if (!hasPeer) assert.match(result.reason, /late\.txt.*추론/);
  }
});

test('codex: 종료 코드가 0이 아닌 Bash가 남긴 파일도 PostToolUse에서 기록한다', (t) => {
  const repo = setup(t);
  const hook = agentHooks(repo, 'codex', agents.codex.session);
  const { tool_input } = fixture('codex', 'PostToolUse', '-Bash-failure');
  hook('UserPromptSubmit');
  hook('PreToolUse', '-Bash', { tool_input });
  const command = spawnSync('/bin/sh', ['-c', tool_input.command], { cwd: repo.root });
  assert.equal(command.status, 7);
  hook('PostToolUse', '-Bash-failure');
  const result = JSON.parse(hook('Stop'));
  assert.equal(result.decision, 'block');
  assert.match(result.reason, /shell-probe\.txt/);
});

test('antigravity: 열린 대화의 새 입력을 한 번만 추가한다', (t) => {
  const repo = setup(t);
  const { session } = agents.antigravity;
  const hook = agentHooks(repo, 'antigravity', session);
  hook('PreInvocation');
  const id = repo.run(['current', '--session', session]).trim();
  const lastUserInput = '새 요청';
  hook('PreInvocation', '', { lastUserInput, invocationNum: 0 });
  hook('PreInvocation', '', { lastUserInput, invocationNum: 1 });
  hook('PreInvocation', '', { lastUserInput: '', invocationNum: 2 });
  const doc = repo.conversation(id);
  assert.equal(doc.match(/^## /gm).length, 1);
  assert.equal(doc.match(/^### 사용자 \(추가\)$/gm)?.length, 1);
  assert.match(doc, /### 사용자 \(추가\)\n[^]*새 요청/);
});

test('antigravity: 잘못된 입력을 이벤트 이름으로 기록하고 기본 응답을 반환한다', (t) => {
  const repo = setup(t);
  for (const [event, expected] of Object.entries({
    PreInvocation: '{}\n', PreToolUse: '', PostToolUse: '{}\n', Stop: agents.antigravity.done,
  })) {
    assert.equal(repo.run(['hook', 'antigravity', event], '{'), expected);
  }
  const errors = readFileSync(join(repo.root, '.claude/state/records/errors.log'), 'utf8');
  for (const event of ['PreInvocation', 'PreToolUse', 'PostToolUse', 'Stop']) {
    assert.match(errors, new RegExp(`${event}: SyntaxError`));
  }
});

test('current는 Orca 워커별 대화를 찾고 여러 워커의 번호를 혼동하지 않는다', (t) => {
  const repo = setup(t);
  agentHooks(repo, 'antigravity', agents.antigravity.session, 'orca-a')('PreInvocation');
  const agyId = repo.run(['current', '--session', agents.antigravity.session]);
  assert.equal(repo.run(['current'], undefined, 'orca-a'), agyId);
  assert.equal(repo.run(['current']), agyId);
  agentHooks(repo, 'codex', agents.codex.session, 'orca-b')('UserPromptSubmit');
  const codexId = repo.run(['current', '--session', agents.codex.session]);
  assert.notEqual(agyId, codexId);
  assert.equal(repo.run(['current'], undefined, 'orca-b'), codexId);
  assert.equal(repo.run(['current'], undefined, 'orca-unrelated'), '\n');
  assert.equal(repo.run(['current']), '\n');
});

function configuredAntigravity(event) {
  const config = JSON.parse(readFileSync(new URL('../../../.agents/hooks.json', import.meta.url), 'utf8'));
  const [entry] = config['tourist-records'][event];
  return (entry.hooks?.[0] ?? entry).command;
}

for (const mode of ['direct argv', 'shell']) {
  test(`antigravity: 프로젝트 훅 네 개를 ${mode}로 실행한다`, (t) => {
    const repo = setup(t);
    cpSync(new URL('../', import.meta.url), join(repo.root, 'scripts/records'), { recursive: true });
    symlinkSync(fileURLToPath(new URL('../../../node_modules', import.meta.url)), join(repo.root, 'node_modules'), 'junction');
    const env = { ...process.env, PATH: [dirname(process.execPath), process.env.PATH].join(delimiter) };
    delete env.RECORDS_ROOT;
    delete env.CLAUDE_PROJECT_DIR;
    const session = agents.antigravity.session;

    function run(event, suffix = '') {
      const command = configuredAntigravity(event);
      // Decode the plain and quoted arguments used by the config, without shell expansion.
      const args = command.match(/(?:[^\s'"]+|'[^']*'|"[^"]*")+/g)
        .map((argument) => argument.replace(/'([^']*)'|"([^"]*)"/g, (_quoted, single, double) => single ?? double));
      const [file, ...argv] = mode === 'shell' ? ['/bin/sh', '-c', command] : args;
      const result = spawnSync(file, argv, {
        cwd: repo.root,
        env,
        input: JSON.stringify({ ...fixture('antigravity', event, suffix), cwd: repo.root }),
        encoding: 'utf8',
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, '');
      return result.stdout;
    }

    assert.equal(run('PreInvocation'), '{}\n');
    const id = repo.run(['current', '--session', session]).trim();
    assert.match(id, /^\d{4}-\d{2}-\d{2}-T001$/);
    assert.equal(run('PreToolUse', '-run_command'), '');
    repo.write('shell-probe.txt', 'edited by the tool');
    assert.equal(run('PostToolUse', '-run_command'), '{}\n');
    const stop = JSON.parse(run('Stop'));
    assert.equal(stop.decision, 'continue');
    assert.match(stop.reason, /shell-probe\.txt/);
    repo.devlog(id);
    assert.equal(run('Stop'), agents.antigravity.done);
    assert.equal(repo.run(['current', '--session', session]), '\n');
  });
}

function configuredStart(agent) {
  if (agent === 'antigravity') return configuredAntigravity('PreInvocation');
  const file = { codex: '.codex/hooks.json', claude: '.claude/settings.json' }[agent];
  const config = JSON.parse(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'));
  return config.hooks.UserPromptSubmit[0].hooks[0].command;
}

for (const agent of ['codex', 'antigravity', 'claude']) {
  test(`${agent}: 의존성이 빠진 새 저장소에서 훅 오류를 기록하고 종료 코드 0을 반환한다`, (t) => {
    const repo = setup(t);
    const event = agent === 'antigravity' ? 'PreInvocation' : 'UserPromptSubmit';
    cpSync(new URL('../', import.meta.url), join(repo.root, 'scripts/records'), { recursive: true });
    const result = spawnSync('/bin/sh', ['-c', configuredStart(agent)], {
      cwd: repo.root, env: { ...process.env, RECORDS_ROOT: repo.root, CLAUDE_PROJECT_DIR: repo.root },
      input: JSON.stringify(agent === 'claude' ? { session_id: 'claude', prompt: 'probe' } : fixture(agent, event)),
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout, agent === 'antigravity' ? '{}\n' : '');
    const errors = readFileSync(join(repo.root, '.claude/state/records/errors.log'), 'utf8');
    assert.match(errors, new RegExp(`${event}: .*Cannot find package 'yaml'`));
  });
}

test('codex: 프로젝트 훅은 상속된 Claude 레포 대신 실행 프로젝트에 기록한다', (t) => {
  const repo = setup(t);
  mkdirSync(join(repo.root, 'scripts/records'), { recursive: true });
  writeFileSync(join(repo.root, 'scripts/records/record.mjs'), `await import(${JSON.stringify(new URL('../record.mjs', import.meta.url).href)});\n`);
  const unrelated = join(repo.root, 'unrelated');
  const result = spawnSync('/bin/sh', ['-c', configuredStart('codex')], {
    cwd: repo.root, env: { ...process.env, RECORDS_ROOT: '', CLAUDE_PROJECT_DIR: unrelated },
    input: JSON.stringify(fixture('codex', 'UserPromptSubmit')), encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(existsSync(join(unrelated, 'docs')), false);
  assert.match(repo.run(['current', '--session', agents.codex.session]), /-T001/);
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
