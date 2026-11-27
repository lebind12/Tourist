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
