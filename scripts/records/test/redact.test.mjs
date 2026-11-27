import assert from 'node:assert/strict';
import test from 'node:test';
import { redact } from '../lib/redact.mjs';

test('API 키와 토큰을 가린다', () => {
  assert.equal(redact('key sk-ant-api03-abcdefghijklmnopqrstuv'), 'key [REDACTED]');
  assert.equal(redact('ghp_0123456789abcdefghijklmnopqrstuvwxyz'), '[REDACTED]');
  assert.equal(redact('AKIAABCDEFGHIJKLMNOP'), '[REDACTED]');
  assert.equal(redact('Authorization: Bearer eyJhbGciOi.abc.def'), 'Authorization: Bearer [REDACTED]');
  assert.equal(redact('password=hunter2 다음'), 'password=[REDACTED] 다음');
  assert.equal(redact('TOSS_SECRET_KEY: test_sk_abc123'), 'TOSS_SECRET_KEY: [REDACTED]');
});

test('단어형 비밀값 키워드는 대소문자와 관계없이 가린다', () => {
  assert.equal(redact('Password: hunter2'), 'Password: [REDACTED]');
  assert.equal(redact('Token=abc123'), 'Token=[REDACTED]');
});

test('일반 문장은 그대로 둔다', () => {
  assert.equal(redact('비관적 락으로 성공 1건 고정'), '비관적 락으로 성공 1건 고정');
  assert.equal(redact('the monkey: banana'), 'the monkey: banana');
});

test('비밀값 없는 산문 속 키와 구두점을 보존한다', () => {
  const prose = '`` `Password:`, ``, `TOSS_SECRET_KEY:`, token=, next';
  assert.equal(redact(prose), prose);
  for (const delimiter of ',;)]}>') {
    assert.equal(redact(`token: ${delimiter}`), `token: ${delimiter}`);
  }
});

test('따옴표와 백틱 안의 비밀값 전체를 가린다', () => {
  assert.equal(redact('password: "p@ss w0rd"'), 'password: "[REDACTED]"');
  assert.equal(redact("secret='p@ss w0rd'"), "secret='[REDACTED]'");
  assert.equal(redact('PASSWORD=`abc`'), 'PASSWORD=`[REDACTED]`');
  assert.equal(redact('TOSS_SECRET_KEY="p@ss \\"w0rd"'), 'TOSS_SECRET_KEY="[REDACTED]"');
  assert.equal(redact('`password=1` 뒤'), '`password=[REDACTED]` 뒤');
});

test('키와 값 사이에서 줄바꿈을 넘지 않는다', () => {
  const lines = 'token:\t\n다음 줄\nTOSS_SECRET_KEY: \r\n다음 줄';
  assert.equal(redact(lines), lines);
});

test('구두점 뒤에 값이 붙어 있으면 함께 가린다', () => {
  for (const delimiter of '),;]}>') {
    assert.equal(redact(`password=${delimiter}demo123 다음`), 'password=[REDACTED] 다음');
  }
  assert.equal(redact('`token=)` 뒤'), '`token=)` 뒤');
});

test('줄바꿈이 있어도 닫는 따옴표까지 값을 가린다', () => {
  assert.equal(redact('password="one\ntwo" 다음'), 'password="[REDACTED]" 다음');
  assert.equal(redact("secret='one\r\ntwo' 다음"), "secret='[REDACTED]' 다음");
  assert.equal(redact('TOSS_SECRET_KEY=`one\\\ntwo` 다음'), 'TOSS_SECRET_KEY=`[REDACTED]` 다음');
});

test('연속 대입에서 키와 구분자를 보존하고 비밀값만 가린다', () => {
  assert.equal(redact('token=a;password="one two"'), 'token=[REDACTED];password="[REDACTED]"');
  assert.equal(redact('token=a; MODE=demo;TOSS_SECRET_KEY="one two";Password=b'),
    'token=[REDACTED]; MODE=demo;TOSS_SECRET_KEY="[REDACTED]";Password=[REDACTED]');
  assert.equal(redact('token=;password="one two"'), 'token=;password="[REDACTED]"');
});

const overlappingRules = [
  ['따옴표 안 Bearer 뒤에 새 대입과 산문',
    'token="Bearer dummy"\npassword="review sample"\nnext line',
    'token="[REDACTED]"\npassword="[REDACTED]"\nnext line'],
  ['따옴표 안 Bearer 뒤에 산문',
    "token='Bearer dummy'\nordinary prose",
    "token='[REDACTED]'\nordinary prose"],
  ['독립 Bearer 뒤에 하이픈 키 대입',
    'Authorization: Bearer dummy;api-key="demo value" 이후',
    'Authorization: Bearer [REDACTED];api-key="[REDACTED]" 이후'],
  ['독립 Bearer에 따옴표로 감싼 값',
    'Authorization: Bearer "dummy sample"\nordinary prose',
    'Authorization: Bearer "[REDACTED]"\nordinary prose'],
  ['따옴표 없는 대입값에 Bearer 접두어',
    'token=Bearer dummy 문장',
    'token=[REDACTED] 문장'],
  ['대입값의 Bearer 접두어 뒤에 따옴표',
    'token=Bearer "dummy sample" 문장',
    'token="[REDACTED]" 문장'],
  ['세미콜론 뒤 하이픈 키',
    'token=a;api-key="demo value"',
    'token=[REDACTED];api-key="[REDACTED]"'],
  ['세미콜론 뒤 접두어가 있는 키',
    'token=a;client-secret="demo value";db.password : "one two"',
    'token=[REDACTED];client-secret="[REDACTED]";db.password : "[REDACTED]"'],
  ['콜론·탭·공백 및 두 종류의 키',
    'token=a; PaSSword :\t"one two";TOSS_SECRET_KEY \t= "three four" 문장',
    'token=[REDACTED]; PaSSword :\t"[REDACTED]";TOSS_SECRET_KEY \t= "[REDACTED]" 문장'],
  ['빈 값 다음 대입. 콜론 및 공백 포함',
    'token=; api-key : "demo value"',
    'token=; api-key : "[REDACTED]"'],
];

for (const [name, input, expected] of overlappingRules) {
  test(name, () => assert.equal(redact(input), expected));
}

test('단독 가림이 되는 값은 인접 JSON 필드에 조합해도 독립적으로 가린다', () => {
  const fields = [
    ['token=FIXTURE_FIRST', 'token=[REDACTED]'],
    ['Bearer FIXTURE_SECOND', 'Bearer [REDACTED]'],
    ['password="FIXTURE WITH SPACES"', 'password="[REDACTED]"'],
    ['ghp_0123456789abcdefghijklmnopqrstuvwxyz', '[REDACTED]'],
  ];
  for (const [input, expected] of fields) assert.equal(redact(input), expected);
  for (const [first, maskedFirst] of fields) {
    for (const [second, maskedSecond] of fields) {
      for (const spacing of [undefined, 2]) {
        const input = { message: first, authorization: second, detail: 'normal "quoted" text' };
        const expected = { message: maskedFirst, authorization: maskedSecond, detail: input.detail };
        assert.equal(redact(JSON.stringify(input, null, spacing)), JSON.stringify(expected, null, spacing));
      }
    }
  }
});

test('쉼표 로그와 세미콜론 대입은 각 필드와 일반 문장을 보존한다', () => {
  const cases = [
    ['token=FIXTURE_A,authorization:Bearer FIXTURE_B,detail=ordinary text',
      'token=[REDACTED],authorization:Bearer [REDACTED],detail=ordinary text'],
    ['Bearer FIXTURE_A, api-key="FIXTURE B", message=ordinary text',
      'Bearer [REDACTED], api-key="[REDACTED]", message=ordinary text'],
    ['token=)FIXTURE_A;api-key : "FIXTURE B";detail=ordinary text',
      'token=[REDACTED];api-key : "[REDACTED]";detail=ordinary text'],
    ['token=FIXTURE_A;--password="FIXTURE B";detail=ordinary text',
      'token=[REDACTED];--password="[REDACTED]";detail=ordinary text'],
    ['token=part,of,one,FIXTURE 주변 문장', 'token=[REDACTED] 주변 문장'],
  ];
  for (const [input, expected] of cases) assert.equal(redact(input), expected);
});

test('Markdown의 여러 백틱이 대입값의 단일 백틱과 짝을 이루지 않는다', () => {
  const assignments = [
    ['const token = `SYNTHETIC_CHARLIE`;', 'const token = `[REDACTED]`;'],
    ['api-key: "SYNTHETIC DELTA"', 'api-key: "[REDACTED]"'],
    ['passwd=`SYNTHETIC_FIRST\nSYNTHETIC_SECOND`', 'passwd=`[REDACTED]`'],
  ];
  const formats = [
    (code) => `before\n${code}\nafter`,
    (code) => `before\n\`\`\`js\n${code}\n\`\`\`\nafter`,
    (code) => `before\n  \`\`\`\`javascript\r\n${code}\r\n  \`\`\`\`\`\r\nafter`,
    (code) => `before \`\` ${code} \`\` after`,
  ];
  for (const [input, expected] of assignments) {
    for (const format of formats) assert.equal(redact(format(input)), format(expected));
  }
});

test('펜스 시작 줄의 제목에 가림을 적용하고 CRLF와 본문을 보존한다', () => {
  const input = '```sh title="https://example.test/?token=SYNTHETIC_INFO"\r\nprintf ok\r\n```\r\nafter';
  const expected = '```sh title="https://example.test/?token=[REDACTED]"\r\nprintf ok\r\n```\r\nafter';
  assert.equal(redact(input), expected);
});

test('빈 JS 템플릿은 즉시 닫히고 이중 백틱으로 감싼 실제 값은 전부 가린다', () => {
  const cases = [
    ['const token = ``;\nconst initialized = true;', 'const token = `[REDACTED]`;\nconst initialized = true;'],
    ['const token = `` // empty\nnext()', 'const token = `[REDACTED]` // empty\nnext()'],
    ['const token = ``\nconst ready = true;', 'const token = `[REDACTED]`\nconst ready = true;'],
    ['```js\nconst token = ``;\nlet passwd = ``;\nnext()\n```',
      '```js\nconst token = `[REDACTED]`;\nlet passwd = `[REDACTED]`;\nnext()\n```'],
    ['const token = ``;SYNTHETIC`` after', 'const token = ``[REDACTED]`` after'],
    ['token=``SYNTHETIC WITH SPACES`` after', 'token=``[REDACTED]`` after'],
    ['token=``;SYNTHETIC`` after', 'token=``[REDACTED]`` after'],
    ['password: `` SYNTHETIC WITH SPACES `` after', 'password: ``[REDACTED]`` after'],
  ];
  for (const [input, expected] of cases) assert.equal(redact(input), expected);
});

test('JS 펜스에서 주석 표식을 포함한 코드와 실제 주석을 구분한다', () => {
  const code = [
    'const url = "https://example.test";',
    'const pattern = /[/*]/;',
    'settings.token = ``;',
    'audit();',
    '/** Example password=``//SYNTHETIC`VALUE`` */',
    'settings.password = ``;',
  ];
  const expected = [
    'const url = "https://example.test";',
    'const pattern = /[/*]/;',
    'settings.token = `[REDACTED]`;',
    'audit();',
    '/** Example password=``[REDACTED]`` */',
    'settings.password = `[REDACTED]`;',
  ];
  for (const [open, close] of [['```', '````'], ['~~~', '~~~~']]) {
    assert.equal(redact([open + 'javascript', ...code, close].join('\r\n')),
      [open + 'javascript', ...expected, close].join('\r\n'));
  }
});
