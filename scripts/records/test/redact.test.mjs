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

test('일반 문장은 그대로 둔다', () => {
  assert.equal(redact('비관적 락으로 성공 1건 고정'), '비관적 락으로 성공 1건 고정');
});
