import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../backfill.mjs', import.meta.url));
const date = '2026-11-27';

function message(type, content, fields = {}) {
  return { type, message: { content }, ...fields };
}

function text(value) {
  return [{ type: 'text', text: value }];
}

function backfill(t, entries, options = []) {
  const root = mkdtempSync(join(tmpdir(), 'records-backfill-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  const livePath = `docs/conversations/${date}.md`;
  const outPath = `docs/conversations/${date}-before-harness.md`;
  const liveText = '기존 대화 원문\n';
  mkdirSync(join(root, 'docs/conversations'), { recursive: true });
  writeFileSync(join(root, livePath), liveText);
  writeFileSync(join(root, 'session.jsonl'), entries.map((entry) => JSON.stringify(entry)).join('\n'));

  const result = spawnSync(process.execPath, [script, 'session.jsonl', date, outPath, ...options], {
    cwd: root, env: { ...process.env, RECORDS_ROOT: root }, encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(root, livePath), 'utf8'), liveText);
  assert.equal(existsSync(join(root, '.claude/state/records/counters', date)), false);
  return readFileSync(join(root, outPath), 'utf8');
}

test('프롬프트 3개짜리 transcript는 B001~B003으로 기록된다', (t) => {
  const contents = backfill(t, [
    message('assistant', text('고아 응답')),
    message('user', '첫 질문\n```'),
    message('assistant', [
      ...text('첫 응답'),
      { type: 'thinking', thinking: '내부 생각' },
      { type: 'tool_use', name: '내부 호출' },
    ]),
    message('user', [{ type: 'tool_result', content: '도구 결과' }]),
    message('user', text('메타 입력'), { isMeta: true }),
    message('user', text('사이드체인 입력'), { isSidechain: true }),
    message('assistant', text('사이드체인 응답'), { isSidechain: true }),
    message('assistant', text('첫 응답 계속')),
    message('user', text('둘째 질문 token=sample-token')),
    message('assistant', text('둘째 응답 password=sample-password')),
    message('user', '──── From: 워커\n셋째 메시지'),
    message('assistant', text('셋째 응답')),
  ]);

  assert.deepEqual(contents.match(/^## \d{4}-\d{2}-\d{2}-B\d+/gm), [
    `## ${date}-B001`, `## ${date}-B002`, `## ${date}-B003`,
  ]);
  assert.match(contents, /^---\n[\s\S]*\ntype: conversation\n/);
  assert.match(contents, /B001[^\n]*\n\n### 사용자\n````text\n첫 질문\n```\n````\n\n### 응답\n```markdown\n첫 응답\n\n첫 응답 계속\n```/);
  assert.match(contents, /B002[^\n]*\n\n### 사용자\n```text\n둘째 질문 token=\[REDACTED\]\n```\n\n### 응답\n```markdown\n둘째 응답 password=\[REDACTED\]\n```/);
  assert.match(contents, /B003[^\n]*\n\n### Orca 메시지\n```text\n──── From: 워커\n셋째 메시지\n```\n\n### 응답\n```markdown\n셋째 응답\n```/);
  assert.doesNotMatch(contents, /고아 응답|내부 생각|내부 호출|도구 결과|메타 입력|사이드체인/);
});

test('--until 이후 프롬프트는 제외한다', (t) => {
  const contents = backfill(t, [
    message('user', '이전 질문', { timestamp: '2026-11-27T06:57:59+09:00' }),
    message('assistant', text('이전 응답')),
    message('user', '경계 질문', { timestamp: '2026-11-27T06:58:00+09:00' }),
    message('assistant', text('경계 응답')),
    message('user', '이후 질문', { timestamp: '2026-11-27T06:58:01+09:00' }),
    message('assistant', text('이후 응답')),
  ], ['--until', '2026-11-26T21:58:00Z']);

  assert.match(contents, /B001 · 06:57[\s\S]*이전 질문[\s\S]*이전 응답/);
  assert.doesNotMatch(contents, /B002|경계|이후/);
});

test('백필 CLI는 가림 규칙이 겹쳐도 양쪽 발화의 키와 산문을 보존한다', (t) => {
  const contents = backfill(t, [
    message('user', 'token="Bearer dummy"\npassword="review sample"\nnext line'),
    message('assistant', text('token=a;api-key : "demo value"\nreply continues')),
  ]);

  assert.match(contents, /token="\[REDACTED\]"\npassword="\[REDACTED\]"\nnext line\n/);
  assert.match(contents, /token=\[REDACTED\];api-key : "\[REDACTED\]"\nreply continues\n/);
  assert.doesNotMatch(contents, /dummy|review sample|demo value/);
});

test('백필 CLI는 양쪽 발화의 압축 JSON과 공백 JSON을 파싱 가능한 상태로 보존한다', (t) => {
  const data = {
    message: 'token=FIXTURE_FIRST',
    authorization: 'Bearer FIXTURE_SECOND',
    note: 'ordinary "quoted" text',
  };
  const compact = JSON.stringify(data);
  const spaced = JSON.stringify(data, null, 2);
  const contents = backfill(t, [
    message('user', `user before\n${compact}\nuser after`),
    message('assistant', text(`assistant before\n${spaced}\nassistant after`)),
    message('user', `user before\n${spaced}\nuser after`),
    message('assistant', text(`assistant before\n${compact}\nassistant after`)),
  ]);
  const blocks = [...contents.matchAll(/```(?:text|markdown)\n(user|assistant) before\n([\s\S]*?)\n\1 after\n```/g)];
  assert.deepEqual(blocks.map((block) => block[1]), ['user', 'assistant', 'user', 'assistant']);
  for (const [, , json] of blocks) {
    assert.deepEqual(JSON.parse(json), { ...data, message: 'token=[REDACTED]', authorization: 'Bearer [REDACTED]' });
  }
  assert.doesNotMatch(contents, /FIXTURE_FIRST|FIXTURE_SECOND/);
});

test('백필 CLI는 양쪽 발화에서 같은 대입을 평문과 Markdown 펜스 모두에서 가린다', (t) => {
  const code = 'const token = `SYNTHETIC_CHARLIE`;';
  const masked = 'const token = `[REDACTED]`;';
  const fenced = (input) => `before fence\n\`\`\`js\n${input}\n\`\`\`\nafter fence`;
  const plain = (input) => `before plain\n${input}\nafter plain`;
  const contents = backfill(t, [
    message('user', plain(code)),
    message('assistant', text(fenced(code))),
    message('user', fenced(code)),
    message('assistant', text(plain(code))),
  ]);

  const blocks = [...contents.matchAll(/^(`{3,})(text|markdown)\n([\s\S]*?)\n\1$/gm)];
  assert.deepEqual(blocks.map(([, , type]) => type), ['text', 'markdown', 'text', 'markdown']);
  assert.deepEqual([blocks[0][3], blocks[3][3]], [plain(masked), plain(masked)]);
  assert.deepEqual([blocks[1][3], blocks[2][3]], [fenced(masked), fenced(masked)]);
  assert.doesNotMatch(contents, /SYNTHETIC_CHARLIE/);
});

test('백필 CLI는 양쪽 발화의 펜스 시작 줄과 본문을 함께 가린다', (t) => {
  const input = [
    'before heading',
    '```sh title="https://example.test/file?token=SYNTHETIC_INFO"',
    'printf ok',
    'password="SYNTHETIC_BODY"',
    '```',
    'after heading',
  ].join('\n');
  const expected = [
    'before heading',
    '```sh title="https://example.test/file?token=[REDACTED]"',
    'printf ok',
    'password="[REDACTED]"',
    '```',
    'after heading',
  ].join('\n');
  const contents = backfill(t, [message('user', input), message('assistant', text(input))]);
  const blocks = [...contents.matchAll(/^(`{3,})(text|markdown)\n([\s\S]*?)\n\1$/gm)];
  assert.deepEqual(blocks.map(([, , type, body]) => [type, body]), [
    ['text', expected], ['markdown', expected],
  ]);
  assert.doesNotMatch(contents, /SYNTHETIC_INFO|SYNTHETIC_BODY/);
});

test('백필 CLI는 양쪽 발화의 빈 템플릿 뒤 코드와 문장을 보존한다', (t) => {
  const code = 'const token = ``;\nconst initialized = true;';
  const expected = 'const token = `[REDACTED]`;\nconst initialized = true;';
  const contents = backfill(t, [
    message('user', `${code}\nuser follow-up`),
    message('assistant', text(`${code}\nassistant follow-up`)),
  ]);
  const blocks = [...contents.matchAll(/^(`{3,})(text|markdown)\n([\s\S]*?)\n\1$/gm)];
  assert.deepEqual(blocks.map(([, , type, body]) => [type, body]), [
    ['text', `${expected}\nuser follow-up`],
    ['markdown', `${expected}\nassistant follow-up`],
  ]);
});

test('백필 CLI는 양쪽 화자에서 JS 빈 값과 모호한 Markdown 값을 구분한다', (t) => {
  const fence = (lang, code) => '\x60\x60\x60' + lang + '\n' + code + '\n\x60\x60\x60';
  const paired = 'const token = ``;SYNTHETIC_PAIRED`` (example)';
  const properties = 'settings.token = ``;\naudit();\nsettings.password = ``;\ndone();';
  const maskedProperties = 'settings.token = `[REDACTED]`;\naudit();\nsettings.password = `[REDACTED]`;\ndone();';
  const object = 'const settings = {\n  token: ``,\n  enabled: true,\n  password: ``,\n};\naudit();';
  const maskedObject = 'const settings = {\n  token: `[REDACTED]`,\n  enabled: true,\n  password: `[REDACTED]`,\n};\naudit();';
  const declaration = 'const token = ``;\nconst initialized = true;';
  const maskedDeclaration = 'const token = `[REDACTED]`;\nconst initialized = true;';
  const cases = [
    [paired, 'const token = ``[REDACTED]`` (example)'],
    [fence('js', properties), fence('js', maskedProperties)],
    [fence('javascript', object), fence('javascript', maskedObject)],
    [declaration, maskedDeclaration],
    [properties, 'settings.token = ``[REDACTED]``;\ndone();'],
    [fence('', properties), fence('', 'settings.token = ``[REDACTED]``;\ndone();')],
    [fence('js', 'const token = ``SYNTHETIC_PAIRED``;'),
      fence('js', 'const token = ``[REDACTED]``;')],
  ];
  const wrap = (body) => 'before\n' + body + '\nafter';
  const contents = backfill(t, cases.flatMap(([input]) => [
    message('user', wrap(input)), message('assistant', text(wrap(input))),
  ]));
  const blocks = [...contents.matchAll(/^(`{3,})(text|markdown)\n([\s\S]*?)\n\1$/gm)];
  assert.deepEqual(blocks.map(([, , type, body]) => [type, body]), cases.flatMap(([, expected]) => [
    ['text', wrap(expected)], ['markdown', wrap(expected)],
  ]));
  assert.doesNotMatch(contents, /SYNTHETIC_PAIRED/);
});

test('양쪽 화자의 두 JS 펜스에서 주석 비밀값을 가리고 빈 대입 사이 코드를 보존한다', (t) => {
  const input = [
    '/** Sample password=``//SYNTHETIC`VALUE`` */',
    'settings.token = ``;',
    'audit();',
    '// Example password=``/*SYNTHETIC_LINE*/`` end comment',
    'settings.password = ``;',
    'done();',
  ].join('\n');
  const expected = [
    '/** Sample password=``[REDACTED]`` */',
    'settings.token = `[REDACTED]`;',
    'audit();',
    '// Example password=``[REDACTED]`` end comment',
    'settings.password = `[REDACTED]`;',
    'done();',
  ].join('\n');
  const wrap = (fence, code) => ['before fence', fence + 'js', code, fence, 'after fence'].join('\n');
  const fences = ['```', '~~~'];
  const contents = backfill(t, fences.flatMap((fence) => [
    message('user', wrap(fence, input)), message('assistant', text(wrap(fence, input))),
  ]));
  const blocks = [...contents.matchAll(/^(`{3,})(text|markdown)\n([\s\S]*?)\n\1$/gm)];
  assert.deepEqual(blocks.map(([, , type, body]) => [type, body]), fences.flatMap((fence) => [
    ['text', wrap(fence, expected)], ['markdown', wrap(fence, expected)],
  ]));
  assert.doesNotMatch(contents, /SYNTHETIC|VALUE/);
});

test('두 JS 펜스와 양쪽 화자에서 보간 템플릿 전체를 가리고 후속 코드를 보존한다', (t) => {
  const input = [
    'const token = `${tenant}-SYNTHETIC_SUFFIX`;',
    'const password = `${SYNTHETIC_FIRST}${SYNTHETIC_SECOND}`;',
    'const secret = `prefix-${`SYNTHETIC_INNER-${tenant}`}-SYNTHETIC_TAIL`;',
    'settings.token = ``;',
    'audit();',
    'settings.password = ``;',
    'done();',
  ].join('\n');
  const expected = [
    'const token = `[REDACTED]`;',
    'const password = `[REDACTED]`;',
    'const secret = `[REDACTED]`;',
    'settings.token = `[REDACTED]`;',
    'audit();',
    'settings.password = `[REDACTED]`;',
    'done();',
  ].join('\n');
  const wrap = (fence, code) => ['before fence', fence + 'js', code, fence, 'after fence'].join('\n');
  const fences = ['```', '~~~'];
  const contents = backfill(t, fences.flatMap((fence) => [
    message('user', wrap(fence, input)), message('assistant', text(wrap(fence, input))),
  ]));
  const blocks = [...contents.matchAll(/^(`{3,})(text|markdown)\n([\s\S]*?)\n\1$/gm)];
  assert.deepEqual(blocks.map(([, , type, body]) => [type, body]), fences.flatMap((fence) => [
    ['text', wrap(fence, expected)], ['markdown', wrap(fence, expected)],
  ]));
  assert.doesNotMatch(contents, /SYNTHETIC|\$\{/);
});
