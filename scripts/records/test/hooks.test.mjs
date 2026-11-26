import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { loadTurn, saveTurn } from '../lib/turn.mjs';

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

  function runHook(name, input, now) {
    const script = fileURLToPath(new URL(`../hooks/${name}.mjs`, import.meta.url));
    const clock = `globalThis.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [${JSON.stringify(now)}])); }
      static now() { return Date.parse(${JSON.stringify(now)}); }
    };`;
    const args = now ? ['--import', `data:text/javascript,${encodeURIComponent(clock)}`, script] : [script];
    const out = spawnSync(process.execPath, args, {
      cwd: root,
      env: { ...process.env, RECORDS_ROOT: root },
      input: JSON.stringify(input),
      encoding: 'utf8',
    });
    assert.ifError(out.error);
    assert.equal(out.status, 0, out.stderr);
    return out;
  }

  function transcriptFile(sessionId) {
    return `.claude/state/${sessionId}.jsonl`;
  }

  function prompt(value = '좌석 락 넣어줘', session_id = 's') {
    const transcript_path = join(root, transcriptFile(session_id));
    return runHook('user-prompt-submit', { session_id, prompt: value, transcript_path });
  }

  function transcript(entries, sessionId = 's') {
    const lines = entries.map((entry) => {
      if (!Array.isArray(entry)) return JSON.stringify(entry);
      const [type, text, promptId] = entry;
      return JSON.stringify({
        type,
        promptId,
        message: { content: type === 'user' && !promptId ? text : [{ type: 'text', text }] },
      });
    });
    return write(transcriptFile(sessionId), lines.length ? lines.join('\n') + '\n' : '');
  }

  function stop(response = 'B2', { session_id = 's', stop_hook_active = false } = {}) {
    const transcript_path = transcript([['user', '질문'], ['assistant', response]], session_id);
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

function configureCapture(write, commands) {
  write('scripts/capture/targets.yaml', stringify({
    targets: Object.entries(commands).map(([name, run]) => ({
      name, type: 'command', run, auto: true,
    })),
  }));
}

function capturePath(root) {
  const state = loadTurn(root, 's');
  return join(root, 'docs/assets/captures', state.date, 'T001');
}

test('변경 없는 대화는 before 디렉터리를 지운다', (t) => {
  const { root, write, prompt, stop } = setup(t);
  configureCapture(write, { echo: 'echo 안녕' });
  prompt();
  const path = capturePath(root);
  assert.ok(existsSync(join(path, 'before/meta.json')));
  assert.equal(stop().stdout, '');
  assert.equal(existsSync(path), false);
});

test('변경 있는 대화는 after를 찍고 비교 문서를 만든다', (t) => {
  const { root, write, prompt, stop } = setup(t);
  configureCapture(write, { check: 'if [ -f src/A.java ]; then echo exists; else echo missing; fi' });
  prompt('좌석 락 추가');
  const { date, turnId } = loadTurn(root, 's');
  write('src/A.java');
  write(`docs/devlog/${date}.md`, `## ${turnId}\n`);
  assert.equal(stop().stdout, '');

  const path = capturePath(root);
  for (const phase of ['before', 'after']) {
    assert.ok(existsSync(join(path, phase, 'meta.json')));
  }
  const doc = readFileSync(join(root, 'docs/changes', `${turnId}.md`), 'utf8');
  assert.match(doc, /## 바뀐 파일[\s\S]*src\/A\.java/);
  assert.match(doc, /## 요청[\s\S]*좌석 락 추가/);
  assert.match(doc, /```text\n\$ [^\n]+\nmissing\nexit 0\n```/);
  assert.match(doc, /```text\n\$ [^\n]+\nexists\nexit 0\n```/);
});

test('막혔다가 다시 Stop될 때 after를 두 번 찍지 않는다', (t) => {
  const { root, write, prompt, stop } = setup(t);
  configureCapture(write, { count: 'echo run >> .claude/state/count; echo ok' });
  prompt();
  write('src/A.java');
  assert.equal(JSON.parse(stop().stdout).decision, 'block');
  assert.equal(loadTurn(root, 's').afterCaptured, true);
  assert.equal(stop('이어서', { stop_hook_active: true }).stdout, '');
  assert.equal(readFileSync(join(root, '.claude/state/count'), 'utf8'), 'run\nrun\n');
});

test('수동 대상만 설정하면 before 경로를 만들지 않는다', (t) => {
  const { root, write, prompt } = setup(t);
  write('scripts/capture/targets.yaml', stringify({
    targets: [{ name: 'manual', type: 'command', run: 'echo manual', auto: false }],
  }));
  assert.equal(prompt().stdout, '');
  assert.equal(loadTurn(root, 's').captureDir, null);
  assert.equal(existsSync(capturePath(root)), false);
});

for (const hook of ['user-prompt-submit', 'stop']) {
  test(`${hook}은 SIGTERM 때 상태와 부분 메타데이터를 남기고 0으로 끝난다`, {
    skip: process.platform === 'win32', timeout: 8000,
  }, async (t) => {
    const { root, write, prompt, transcript } = setup(t);
    configureCapture(write, {
      first: 'echo captured',
      slow: hook === 'stop'
        ? 'if [ -f src/A.java ]; then touch docs/started; sleep 15; fi'
        : 'touch docs/started; sleep 15',
    });
    const input = { session_id: 's', prompt: '질문' };
    const phase = hook === 'stop' ? 'after' : 'before';
    if (hook === 'stop') {
      prompt();
      write('src/A.java');
      input.transcript_path = transcript([['user', '질문'], ['assistant', '응답']]);
    }
    const script = fileURLToPath(new URL(`../hooks/${hook}.mjs`, import.meta.url));
    const child = spawn(process.execPath, [script], {
      env: { ...process.env, RECORDS_ROOT: root },
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    t.after(() => child.kill());
    const closed = once(child, 'close');
    child.stdin.end(JSON.stringify(input));
    const started = join(root, 'docs/started');
    for (let attempt = 0; attempt < 100 && !existsSync(started); attempt++) await delay(20);
    assert.ok(existsSync(started));
    child.kill('SIGTERM');
    assert.deepEqual(await closed, [0, null]);
    const state = loadTurn(root, 's');
    assert.equal(state.captureDir, capturePath(root));
    if (hook === 'stop') assert.equal(state.responseLine, 1);
    const meta = JSON.parse(readFileSync(join(state.captureDir, phase, 'meta.json'), 'utf8'));
    assert.equal(meta.targets[0].name, 'first');
    assert.equal(meta.targets[0].status, 'ok');
  });
}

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
  assert.equal(loadTurn(root, 's')?.finished, true);
});

test('stop_hook_active면 막지 않는다', (t) => {
  const { root, write, prompt, stop } = setup(t);
  prompt();
  assert.ok(loadTurn(root, 's'));
  write('src/A.java');
  const out = stop('B2', { stop_hook_active: true });
  assert.equal(out.stdout.trim(), '');
  assert.equal(loadTurn(root, 's')?.finished, true);
});

test('Esc 후 재입력해도 첫 요청의 응답과 변경을 보존한다', (t) => {
  const { root, write, prompt, runHook, transcript, conversation } = setup(t);
  const history = [['user', '앞선 대화'], ['assistant', '이전 응답']];
  transcript(history);
  prompt('첫 요청');
  const first = loadTurn(root, 's');
  write('src/A.java');
  prompt('추가 메시지');
  const current = loadTurn(root, 's');
  const transcript_path = transcript([
    ...history,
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

for (const withHistory of [false, true]) {
  test(`대기열 첨부로 들어온 추가 메시지를 같은 대화에 기록한다 (${withHistory ? '이전 대화 있음' : '첫 대화'})`, (t) => {
    const { root, prompt, runHook, transcript, conversation } = setup(t);
    const history = withHistory ? [['user', '이전 질문'], ['assistant', '이전 응답']] : [];
    const beforePrompt = [...history, ['user', '첫 요청']];
    transcript(beforePrompt);
    prompt('첫 요청');
    const queued = { type: 'attachment', attachment: { type: 'queued_command', prompt: '추가 메시지' } };
    const entries = [...beforePrompt, ['assistant', '앞부분'], queued];
    transcript(entries);
    prompt('추가 메시지');
    const transcript_path = transcript([...entries, ['assistant', '뒷부분']]);
    const out = runHook('stop', { session_id: 's', transcript_path, stop_hook_active: false });

    assert.equal(out.stdout, '');
    const doc = conversation();
    assert.equal(doc.match(/^## \d{4}-\d{2}-\d{2}-T\d+ · /gm).length, 1);
    assert.match(doc, /### 사용자 \(추가\)\n```text\n추가 메시지\n```/);
    assert.match(doc, /### 응답\n```markdown\n앞부분\n\n뒷부분\n```/);
    assert.doesNotMatch(doc, /이전 응답/);
    assert.equal(loadTurn(root, 's')?.finished, true);
  });
}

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

test('코드 변경 없으면 막지 않고 상태를 종료로 표시한다', (t) => {
  const { root, prompt, stop } = setup(t);
  prompt();
  assert.ok(loadTurn(root, 's'));
  assert.equal(stop().stdout.trim(), '');
  assert.equal(loadTurn(root, 's')?.finished, true);
});

test('다른 Stop 훅이 반복 차단해도 새 번호 없이 이어진 응답만 기록한다', (t) => {
  const { root, prompt, runHook, transcript, conversation } = setup(t);
  prompt();
  const entries = [['user', '첫 질문'], ['assistant', '첫 응답']];
  const stop = (messages, stop_hook_active) => runHook('stop', {
    session_id: 's', transcript_path: transcript(messages), stop_hook_active,
  });
  assert.equal(stop(entries, false).stdout, '');
  assert.equal(loadTurn(root, 's')?.finished, true);
  entries.push(['assistant', '이어서 한 답']);
  assert.equal(stop(entries, true).stdout, '');
  assert.equal(stop(entries, true).stdout, '');
  entries.push(['assistant', '마지막 답']);
  assert.equal(stop(entries, true).stdout, '');

  const doc = conversation();
  assert.equal(doc.match(/^## \d{4}-\d{2}-\d{2}-T\d+/gm).length, 1);
  assert.doesNotMatch(doc, /프롬프트 기록 없음/);
  assert.equal(doc.match(/^첫 응답$/gm).length, 1);
  assert.equal(doc.match(/^이어서 한 답$/gm).length, 1);
  assert.match(doc, /### 응답 \(이어서\)\n```markdown\n마지막 답\n```/);

  prompt('다음 질문');
  assert.match(conversation(), /## \d{4}-\d{2}-\d{2}-T002 · \d{2}:\d{2}[\s\S]*다음 질문/);
});

test('종료 뒤 프롬프트 훅 없이 온 Stop은 새 응답만 별도 대화에 기록한다', (t) => {
  const { root, write, prompt, stop, runHook, transcript, conversation } = setup(t);
  prompt();
  assert.equal(stop('첫 응답').stdout, '');
  const finished = loadTurn(root, 's');
  assert.equal(finished.finished, true);

  write('src/B.java');
  const transcript_path = transcript([
    ['user', '질문'], ['assistant', '첫 응답'],
    { type: 'system', subtype: 'stop_hook_summary' },
    { type: 'user', origin: { kind: 'task-notification' }, message: { content: '백그라운드 작업 완료' } },
    ['assistant', '알림후응답'],
  ]);
  const input = { session_id: 's', transcript_path, stop_hook_active: false };
  assert.equal(runHook('stop', input).stdout, '');
  assert.equal(runHook('stop', input).stdout, '');

  const next = loadTurn(root, 's');
  assert.equal(next.turnId, `${next.date}-T002`);
  assert.equal(next.finished, true);
  assert.equal(next.snapshot, null);
  assert.equal(next.responseLine, 4);
  const doc = conversation();
  assert.equal(doc.match(/^첫 응답$/gm).length, 1);
  assert.equal(doc.match(/^알림후응답$/gm).length, 1);
  assert.match(doc, /-T002\n\n> 프롬프트 기록 없음\n\n### 응답\n```markdown\n알림후응답\n```/);
  const errors = readFileSync(join(root, '.claude/state/records/errors.log'), 'utf8');
  assert.equal(errors.trim().split('\n').length, 1);
  assert.match(errors, new RegExp(`${next.turnId}.*snapshot.*skipped`));
});

test('차단된 Stop에 대응 상태가 없으면 대화를 만들지 않는다', (t) => {
  const { root, stop } = setup(t);
  assert.equal(stop('응답', { stop_hook_active: true }).stdout, '');
  assert.equal(existsSync(join(root, 'docs/conversations')), false);
});

test('같은 날이지만 6시간 이상 된 진행 상태를 닫고 새 대화를 시작한다', (t) => {
  const { root, prompt, conversation } = setup(t);
  prompt('옛 요청');
  const state = loadTurn(root, 's');
  saveTurn(root, 's', { ...state, startedAt: new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString() });
  prompt('새 요청');
  const doc = conversation();
  assert.match(doc, /옛 요청\n```\n\n> 대화가 정상 종료되지 않음\n\n## \d{4}-\d{2}-\d{2}-T002 · \d{2}:\d{2}/);
  assert.match(doc, /### 사용자\n```text\n새 요청\n```/);
  assert.doesNotMatch(doc, /### 사용자 \(추가\)/);
});

test('자정을 넘긴 추가 메시지는 시작 날짜의 대화와 변경 기준을 유지한다', (t) => {
  const { root, write, runHook, transcript, conversation } = setup(t);
  const entries = [['user', '첫 요청']];
  const transcript_path = transcript(entries);
  runHook('user-prompt-submit', { session_id: 's', prompt: '첫 요청', transcript_path }, '2026-11-27T14:50:00Z');
  const first = loadTurn(root, 's');
  assert.equal(first.turnId, '2026-11-27-T001');

  write('src/A.java');
  entries.push(['assistant', '자정 전 응답'], { type: 'attachment', attachment: { type: 'queued_command' } });
  transcript(entries);
  runHook('user-prompt-submit', { session_id: 's', prompt: '추가 메시지', transcript_path }, '2026-11-27T15:05:00Z');
  const current = loadTurn(root, 's');
  assert.deepEqual(current, first);

  transcript([...entries, ['assistant', '자정 후 응답']]);
  const out = runHook('stop', { session_id: 's', transcript_path, stop_hook_active: false }, '2026-11-27T15:07:00Z');
  assert.match(JSON.parse(out.stdout).reason, /src\/A\.java.*docs\/devlog\/2026-11-27\.md/);
  assert.deepEqual(readdirSync(join(root, 'docs/conversations')), ['2026-11-27.md']);
  const doc = conversation();
  assert.match(doc, /### 사용자 \(추가\)\n```text\n추가 메시지\n```/);
  assert.match(doc, /### 응답\n```markdown\n자정 전 응답\n\n자정 후 응답\n```/);
  assert.doesNotMatch(doc, /대화가 정상 종료되지 않음/);
});

test('기존 진행 상태에 시작 위치가 없으면 마지막 사용자 항목부터 기록한다', (t) => {
  const { root, prompt, runHook, transcript, conversation } = setup(t);
  prompt();
  const { startLine, ...legacy } = loadTurn(root, 's');
  saveTurn(root, 's', legacy);
  const transcript_path = transcript([
    ['user', '이전 질문'], ['assistant', '이전 응답'],
    ['user', '현재 질문'], ['assistant', '현재 응답'],
  ]);
  assert.equal(runHook('stop', { session_id: 's', transcript_path, stop_hook_active: false }).stdout, '');
  assert.match(conversation(), /### 응답\n```markdown\n현재 응답\n```/);
  assert.doesNotMatch(conversation(), /이전 응답/);
});

test('Orca 세션 상태 파일 변경은 일지 차단을 일으키지 않는다', (t) => {
  const { root, write, prompt, stop } = setup(t);
  write('.gitignore', readFileSync(new URL('../../../.gitignore', import.meta.url), 'utf8'));
  prompt();
  write('.claude/sessions/.last_inbox_check');
  assert.equal(stop().stdout, '');
  assert.equal(loadTurn(root, 's')?.finished, true);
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
  assert.equal(loadTurn(root, 's')?.finished, true);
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
  assert.equal(loadTurn(root, 's')?.finished, true);
});
