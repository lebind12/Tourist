import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadTurn } from '../lib/turn.mjs';

function setup(t, { git = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'records-hooks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (git) execFileSync('git', ['init', '--quiet'], { cwd: root });

  function write(path, content = '') {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    return file;
  }

  function runHook(name, input) {
    const script = fileURLToPath(new URL(`../hooks/${name}.mjs`, import.meta.url));
    const out = spawnSync(process.execPath, [script], {
      cwd: root,
      env: { ...process.env, RECORDS_ROOT: root },
      input: JSON.stringify(input),
      encoding: 'utf8',
    });
    assert.ifError(out.error);
    assert.equal(out.status, 0, out.stderr);
    return out;
  }

  function prompt(value = '좌석 락 넣어줘', session_id = 's') {
    return runHook('user-prompt-submit', { session_id, prompt: value });
  }

  function transcript(entries) {
    return write('.claude/state/session.jsonl', entries.map(([type, text, promptId]) => JSON.stringify({
      type,
      promptId,
      message: { content: type === 'user' && !promptId ? text : [{ type: 'text', text }] },
    })).join('\n') + '\n');
  }

  function stop(response = 'B2', { session_id = 's', stop_hook_active = false } = {}) {
    const transcript_path = transcript([['user', '질문'], ['assistant', response]]);
    return runHook('stop', { session_id, transcript_path, stop_hook_active });
  }

  function conversation() {
    const directory = join(root, 'docs/conversations');
    const [file] = readdirSync(directory);
    return readFileSync(join(directory, file), 'utf8');
  }

  return { root, write, runHook, prompt, stop, conversation, transcript };
}

test('프롬프트 → 응답이 같은 대화 번호로 기록된다', (t) => {
  const { prompt, stop, conversation } = setup(t);
  prompt();
  stop();
  const doc = conversation();
  assert.match(doc, /## \d{4}-\d{2}-\d{2}-T001 · \d{2}:\d{2}/);
  assert.match(doc, /### 사용자\n```text\n좌석 락 넣어줘\n```/);
  assert.match(doc, /### 응답\n```markdown\nB2\n```/);
});

test('UserPromptSubmit은 표준 출력이 비어 있다', (t) => {
  const { prompt } = setup(t);
  const out = prompt();
  assert.equal(out.stdout, '');
});

test('코드 변경 + 일지 없음 → 한 번 막는다', (t) => {
  const { root, write, prompt, stop, conversation, runHook, transcript } = setup(t);
  prompt();
  write('src/A.java');
  const out = stop();
  assert.equal(JSON.parse(out.stdout).decision, 'block');
  assert.match(JSON.parse(out.stdout).reason, /src\/A\.java/);
  const transcript_path = transcript([['user', '질문'], ['assistant', 'B2'], ['assistant', '다음 응답']]);
  const next = runHook('stop', { session_id: 's', transcript_path, stop_hook_active: false });
  assert.equal(next.stdout.trim(), '');
  assert.match(conversation(), /### 응답\n```markdown\nB2\n```\n\n### 응답 \(이어서\)\n```markdown\n다음 응답\n```/);
  assert.equal(loadTurn(root, 's'), null);
});

test('stop_hook_active면 막지 않는다', (t) => {
  const { root, write, prompt, stop } = setup(t);
  prompt();
  assert.ok(loadTurn(root, 's'));
  write('src/A.java');
  const out = stop('B2', { stop_hook_active: true });
  assert.equal(out.stdout.trim(), '');
  assert.equal(loadTurn(root, 's'), null);
});

test('진행 중 추가 프롬프트 이후에도 첫 요청의 응답과 변경을 보존한다', (t) => {
  const { root, write, prompt, runHook, transcript, conversation } = setup(t);
  prompt('첫 요청');
  const first = loadTurn(root, 's');
  write('src/A.java');
  prompt('추가 메시지');
  const current = loadTurn(root, 's');
  const transcript_path = transcript([
    ['user', '앞선 대화'], ['assistant', '이전 응답'],
    ['user', '첫 요청', 'first'], ['assistant', '앞부분'],
    ['user', '[Request interrupted by user]', 'first'],
    ['user', '추가 메시지', 'second'], ['assistant', '뒷부분'],
  ]);
  const out = runHook('stop', { session_id: 's', transcript_path, stop_hook_active: false });

  assert.equal(current.turnId, first.turnId);
  assert.deepEqual(current.snapshot, first.snapshot);
  const doc = conversation();
  assert.equal(doc.match(/^## \d{4}-\d{2}-\d{2}-T\d+ · /gm).length, 1);
  assert.match(doc, /^## \d{4}-\d{2}-\d{2}-T001 · /m);
  assert.match(doc, /### 사용자 \(추가\)\n```text\n추가 메시지\n```/);
  assert.match(doc, /### 응답\n```markdown\n앞부분\n\n뒷부분\n```/);
  assert.doesNotMatch(doc, /이전 응답/);
  assert.equal(JSON.parse(out.stdout).decision, 'block');
  assert.match(JSON.parse(out.stdout).reason, /src\/A\.java/);
});

test('일지에 항목이 있으면 막지 않는다', (t) => {
  const { root, write, prompt, stop } = setup(t);
  prompt();
  const { date, turnId } = loadTurn(root, 's');
  write('src/A.java');
  write(`docs/devlog/${date}.md`, `## ${turnId}\n`);
  assert.equal(stop().stdout.trim(), '');
});

test('응답 본문 펜스 안의 "## <turnId>"는 일지 항목으로 치지 않는다', async (t) => {
  const { root, write } = setup(t);
  const { hasDevlogEntry } = await import('../lib/devlog.mjs');
  const date = '2026-11-28';
  const id = `${date}-T001`;
  const path = `docs/devlog/${date}.md`;
  write(path, `\`\`\`\n## ${id}\n\`\`\`\n`);
  assert.equal(hasDevlogEntry(root, date, id), false);
  write(path, `\`\`\`\`markdown\n\`\`\`\n## ${id}\n\`\`\`\`\n~~~\n## ${id}\n~~~\n## ${id}0\n`);
  assert.equal(hasDevlogEntry(root, date, id), false);
});

test('코드 변경 없으면 막지 않고 상태를 지운다', (t) => {
  const { root, prompt, stop } = setup(t);
  prompt();
  assert.ok(loadTurn(root, 's'));
  assert.equal(stop().stdout.trim(), '');
  assert.equal(loadTurn(root, 's'), null);
});

test('상태 없이 Stop만 오면 새 번호로 응답만 기록한다', (t) => {
  const { conversation, stop } = setup(t);
  assert.equal(stop().stdout.trim(), '');
  const doc = conversation();
  assert.match(doc, /^## \d{4}-\d{2}-\d{2}-T001\b/m);
  assert.match(doc, /^> 프롬프트 기록 없음$/m);
  assert.match(doc, /### 응답\n```markdown\nB2\n```/);
  assert.doesNotMatch(doc, /^### 사용자$/m);
});

test('훅 내부 오류는 종료 코드 0, errors.log에 남는다', (t) => {
  const { root, prompt } = setup(t, { git: false });
  const out = prompt();
  assert.equal(out.stdout, '');
  assert.equal(out.stderr, '');
  assert.ok(existsSync(join(root, '.claude/state/records/errors.log')));
});

test('비밀값이 원문에서 가려진다', (t) => {
  const { prompt, stop, conversation } = setup(t);
  const secret = 'sk-ant-api03-abcdefghijklmnopqrstuv';
  prompt(`키 ${secret}`);
  stop(`Authorization: Bearer ${secret}`);
  const doc = conversation();
  assert.match(doc, /키 \[REDACTED\]/);
  assert.match(doc, /Authorization: Bearer \[REDACTED\]/);
  assert.ok(!doc.includes(secret));
});

test('세션이 겹쳐도 인용문 바깥의 해당 대화에 응답을 기록한다', (t) => {
  const { root, prompt, stop, conversation } = setup(t);
  prompt();
  const { date } = loadTurn(root, 's');
  prompt(`\`\`\`\n## ${date}-T001 · 12:00\n\`\`\``, 'second');
  stop('첫 응답');
  stop('둘째 응답', { session_id: 'second' });
  assert.match(conversation(), /첫 응답\n```\n\n## \d{4}-\d{2}-\d{2}-T002 · \d{2}:\d{2}[\s\S]*둘째 응답\n```/);
});

test('transcript가 없으면 원문 문서에 빈 응답을 쓰지 않고 오류를 남긴다', (t) => {
  const { root, prompt, runHook, conversation } = setup(t);
  prompt();
  const out = runHook('stop', {
    session_id: 's',
    transcript_path: join(root, 'missing.jsonl'),
    stop_hook_active: false,
  });
  assert.equal(out.stdout, '');
  assert.equal(out.stderr, '');
  assert.doesNotMatch(conversation(), /^### 응답$/m);
  assert.ok(existsSync(join(root, '.claude/state/records/errors.log')));
  assert.equal(loadTurn(root, 's'), null);
});

test('transcript 읽기 실패와 별개로 코드 변경을 차단하고 다음 Stop에서 상태를 정리한다', (t) => {
  const { root, write, prompt, stop, runHook, conversation } = setup(t);
  prompt();
  write('src/A.java');
  const out = runHook('stop', {
    session_id: 's',
    transcript_path: join(root, 'missing.jsonl'),
    stop_hook_active: false,
  });
  assert.equal(JSON.parse(out.stdout).decision, 'block');
  assert.match(JSON.parse(out.stdout).reason, /src\/A\.java/);
  assert.ok(existsSync(join(root, '.claude/state/records/errors.log')));
  assert.ok(loadTurn(root, 's'));
  assert.equal(stop('복구된 응답', { stop_hook_active: true }).stdout, '');
  assert.match(conversation(), /### 응답\n```markdown\n복구된 응답\n```/);
  assert.equal(loadTurn(root, 's'), null);
});
