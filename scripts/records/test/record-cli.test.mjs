import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../record.mjs', import.meta.url));

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'records-cli-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  const run = (args, { input, session, cwd = root, recordsRoot = root, claudeRoot } = {}) => {
    const env = { ...process.env };
    delete env.RECORDS_ROOT;
    delete env.CLAUDE_PROJECT_DIR;
    if (recordsRoot) env.RECORDS_ROOT = recordsRoot;
    if (claudeRoot) env.CLAUDE_PROJECT_DIR = claudeRoot;
    delete env.ORCA_AGENT_SESSION_ID;
    if (session) env.ORCA_AGENT_SESSION_ID = session;
    const out = spawnSync(process.execPath, [script, ...args], {
      cwd, env, input, encoding: 'utf8',
    });
    assert.ifError(out.error);
    assert.equal(out.status, 0, out.stderr);
    assert.equal(out.stderr, '');
    return out.stdout;
  };
  return { root, run };
}

test('start → current → end가 같은 번호를 쓴다', (t) => {
  const { root, run } = setup(t);
  const session = 'orca-test';
  const id = run(['start', '--agent', 'codex', '--prompt-stdin'], { input: '시작', session }).trim();
  assert.match(id, /^\d{4}-\d{2}-\d{2}-T001$/);
  assert.equal(run(['current', '--session', session]), `${id}\n`);
  const responsePath = join(root, '.claude/state/response.txt');
  writeFileSync(responsePath, '완료');
  assert.equal(run(['end', '--response-file', responsePath], { session }), '');
  assert.equal(run(['current'], { session }), '\n');
  const doc = readFileSync(join(root, 'docs/conversations', `${id.slice(0, 10)}.md`), 'utf8');
  assert.match(doc, new RegExp(`## ${id}[^]*시작[^]*### 응답[^]*완료`));
  assert.equal(doc.match(/^## /gm).length, 1);
});

test('하위 디렉터리에서 CLI를 실행해도 Git 저장소 루트를 쓴다', (t) => {
  const { root, run } = setup(t);
  const cwd = join(root, 'nested');
  mkdirSync(cwd);
  const id = run(['start', '--agent', 'codex'], { cwd, recordsRoot: null, session: 'subdir' }).trim();
  assert.match(id, /-T001$/);
  assert.equal(run(['current'], { session: 'subdir' }), `${id}\n`);
  assert.equal(existsSync(join(cwd, '.claude')), false);
  assert.ok(existsSync(join(root, 'docs/conversations', `${id.slice(0, 10)}.md`)));
});

test('명시된 기록·Claude 루트가 Git 탐색보다 우선한다', (t) => {
  const { root, run } = setup(t);
  const claudeRoot = join(root, 'claude-project');
  mkdirSync(claudeRoot);
  execFileSync('git', ['init', '--quiet'], { cwd: claudeRoot });
  const session = 'override';
  const id = run(['start', '--agent', 'codex'], { session, claudeRoot }).trim();
  assert.equal(run(['current'], { session, claudeRoot }), `${id}\n`);
  assert.equal(run(['current'], { session, recordsRoot: null, claudeRoot }), '\n');
  const claudeId = run(['start', '--agent', 'codex'], { session, recordsRoot: null, claudeRoot }).trim();
  assert.equal(run(['current'], { session, recordsRoot: null, claudeRoot }), `${claudeId}\n`);
  assert.ok(existsSync(join(claudeRoot, 'docs/conversations', `${claudeId.slice(0, 10)}.md`)));
});

test('end --format block-json은 막을 때만 JSON을 낸다', (t) => {
  const { root, run } = setup(t);
  const session = 'test';
  run(['start', '--agent', 'codex', '--tracks-edits'], { session });
  writeFileSync(join(root, 'code.js'), 'changed');
  run(['touch', 'code.js'], { session });
  const args = ['end', '--format', 'block-json'];
  const result = JSON.parse(run(args, { session }));
  assert.equal(result.decision, 'block');
  assert.match(result.reason, /code\.js/);
  assert.equal(run([...args, '--stop-active'], { session }), '');
});

test('세션 ID가 없으면 종료 코드 0과 errors.log', (t) => {
  const { root, run } = setup(t);
  assert.equal(run(['current']), '');
  const errors = readFileSync(join(root, '.claude/state/records/errors.log'), 'utf8');
  assert.match(errors, /session/i);
});

test('hook claude 매핑은 프롬프트, 편집, 응답을 같은 대화에 기록한다', (t) => {
  const { root, run } = setup(t);
  const hook = (event, input) => run(['hook', 'claude', event], {
    input: JSON.stringify({ session_id: 'claude-test', ...input }),
  });
  assert.equal(hook('UserPromptSubmit', { prompt: '수정해줘' }), '');
  writeFileSync(join(root, 'sample.ipynb'), 'changed');
  assert.equal(hook('PostToolUse', {
    tool_name: 'NotebookEdit', tool_input: { notebook_path: 'sample.ipynb' },
  }), '');
  const transcriptPath = join(root, '.claude/state/transcript.jsonl');
  writeFileSync(transcriptPath, [
    { type: 'user', message: { content: '수정해줘' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: '완료' }] } },
  ].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  const result = JSON.parse(hook('Stop', { transcript_path: transcriptPath }));
  assert.match(result.reason, /sample\.ipynb/);
  const id = run(['current', '--session', 'claude-test']).trim();
  assert.match(readFileSync(join(root, 'docs/conversations', `${id.slice(0, 10)}.md`), 'utf8'),
    / · claude\n[^]*수정해줘[^]*### 응답[^]*완료/);
});

test('실패한 Bash가 남긴 변경도 공용 훅을 거쳐 기록한다', (t) => {
  const { root, run } = setup(t);
  run(['start', '--agent', 'claude', '--tracks-edits'], { session: 'shell' });
  run(['start', '--agent', 'claude', '--tracks-edits'], { session: 'peer' });
  const input = JSON.stringify({ session_id: 'shell', tool_name: 'Bash', tool_use_id: 'failed-command' });
  assert.equal(run(['hook', 'claude', 'PreToolUse'], { input }), '');
  const command = spawnSync('bash', ['-c', 'echo changed > Bash.java; exit 1'], { cwd: root });
  assert.equal(command.status, 1);
  assert.equal(run(['hook', 'claude', 'PostToolUseFailure'], { input }), '');
  assert.match(JSON.parse(run(['end', '--format', 'block-json'], { session: 'shell' })).reason, /Bash\.java/);
});
