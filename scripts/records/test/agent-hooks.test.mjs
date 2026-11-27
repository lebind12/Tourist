import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

const codexSession = 'codex-fixture-session';
const peerSession = 'codex-fixture-peer';

function codexHooks(repo, sessionId = codexSession, orcaId) {
  return (event, suffix = '', overrides = {}) => {
    const input = { ...fixture('codex', event, suffix), session_id: sessionId, ...overrides };
    return repo.run(['hook', 'codex', event], JSON.stringify(input), orcaId);
  };
}

function editWithBash(repo, hook, path) {
  assert.equal(hook('PreToolUse', '-Bash'), '');
  repo.write(path, 'edited by the tool');
  hook('PostToolUse', '-Bash');
}

test('codex: 시작 → 편집 → 종료가 한 대화로 기록되고 제목에 에이전트가 들어간다', (t) => {
  const repo = setup(t);
  const hook = codexHooks(repo);
  assert.equal(hook('UserPromptSubmit'), '');
  const id = repo.run(['current', '--session', codexSession]).trim();
  assert.match(id, /^\d{4}-\d{2}-\d{2}-T001$/);
  editWithBash(repo, hook, 'shell-probe.txt');
  repo.devlog(id);
  assert.equal(hook('Stop'), '');
  assert.equal(repo.run(['current', '--session', codexSession]), '\n');
  const doc = repo.conversation(id);
  assert.match(doc, new RegExp(`^## ${id} · \\d{2}:\\d{2} · codex\\([^)]+\\)$`, 'm'));
  assert.equal(doc.match(/^## /gm).length, 1);
  assert.match(doc, /### 사용자\n[^]*shell-probe/);
  assert.match(doc, /### 응답\n[^]*probe done/);
});

test('codex: 편집 후 일지가 없으면 이유를 남기고 종료를 막는다', (t) => {
  const repo = setup(t);
  const hook = codexHooks(repo);
  hook('UserPromptSubmit');
  editWithBash(repo, hook, 'shell-probe.txt');
  repo.write('patch-probe.txt', 'edited by the tool');
  hook('PostToolUse', '-apply_patch', { cwd: repo.root });
  const result = JSON.parse(hook('Stop'));
  assert.equal(result.decision, 'block');
  assert.match(result.reason, /shell-probe\.txt/);
  assert.match(result.reason, /patch-probe\.txt/);
  const id = repo.run(['current', '--session', codexSession]).trim();
  assert.match(result.reason, new RegExp(`## ${id}`));
  assert.equal(hook('Stop', '', { stop_hook_active: true, last_assistant_message: 'devlog done' }), '');
  assert.equal(repo.run(['current', '--session', codexSession]), '\n');
});

test('codex: 다른 세션의 셸과 겹쳐도 패치의 추가·이동·삭제를 직접 귀속한다', (t) => {
  const repo = setup(t);
  const peer = codexHooks(repo, peerSession);
  const codex = codexHooks(repo);
  const cwd = join(repo.root, 'nested');
  mkdirSync(cwd);
  repo.write('nested/old name.txt', 'old');
  repo.write('nested/deleted.txt', 'old');
  peer('UserPromptSubmit');
  codex('UserPromptSubmit');
  peer('PreToolUse', '-Bash');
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
  codex('PreToolUse', '-apply_patch', { cwd, tool_input });
  renameSync(join(cwd, 'old name.txt'), join(cwd, 'new name.txt'));
  repo.write('nested/new name.txt', 'new');
  repo.write('nested/added.txt', 'added');
  rmSync(join(cwd, 'deleted.txt'));
  codex('PostToolUse', '-apply_patch', { cwd, tool_input });
  peer('PostToolUse', '-Bash');
  const result = JSON.parse(codex('Stop'));
  assert.equal(result.decision, 'block');
  for (const file of ['added.txt', 'deleted.txt', 'new name.txt', 'old name.txt']) {
    assert.ok(result.reason.includes('nested/' + file), result.reason);
  }
  assert.equal(peer('Stop'), '');
});

test('codex: 종료 코드가 0이 아닌 Bash가 남긴 파일도 PostToolUse에서 기록한다', (t) => {
  const repo = setup(t);
  const hook = codexHooks(repo);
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

test('current는 Orca 워커별 대화를 찾고 여러 워커의 번호를 혼동하지 않는다', (t) => {
  const repo = setup(t);
  codexHooks(repo, peerSession, 'orca-a')('UserPromptSubmit');
  const peerId = repo.run(['current', '--session', peerSession]);
  assert.equal(repo.run(['current'], undefined, 'orca-a'), peerId);
  assert.equal(repo.run(['current']), peerId);
  codexHooks(repo, codexSession, 'orca-b')('UserPromptSubmit');
  const codexId = repo.run(['current', '--session', codexSession]);
  assert.notEqual(peerId, codexId);
  assert.equal(repo.run(['current'], undefined, 'orca-b'), codexId);
  assert.equal(repo.run(['current'], undefined, 'orca-unrelated'), '\n');
  assert.equal(repo.run(['current']), '\n');
});

function configuredStart(agent) {
  const file = { codex: '.codex/hooks.json', claude: '.claude/settings.json' }[agent];
  const config = JSON.parse(readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8'));
  return config.hooks.UserPromptSubmit[0].hooks[0].command;
}

for (const agent of ['codex', 'claude']) {
  test(`${agent}: 의존성이 빠진 새 저장소에서 훅 오류를 기록하고 종료 코드 0을 반환한다`, (t) => {
    const repo = setup(t);
    const event = 'UserPromptSubmit';
    cpSync(new URL('../', import.meta.url), join(repo.root, 'scripts/records'), { recursive: true });
    const result = spawnSync('/bin/sh', ['-c', configuredStart(agent)], {
      cwd: repo.root, env: { ...process.env, RECORDS_ROOT: repo.root, CLAUDE_PROJECT_DIR: repo.root },
      input: JSON.stringify(agent === 'claude' ? { session_id: 'claude', prompt: 'probe' } : fixture(agent, event)),
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout, '');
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
  assert.match(repo.run(['current', '--session', codexSession]), /-T001/);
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
