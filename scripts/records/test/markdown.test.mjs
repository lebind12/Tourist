import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'yaml';
import { fence, frontmatter } from '../lib/markdown.mjs';

test('본문에 ``` 가 있으면 더 긴 펜스를 쓴다', () => {
  assert.ok(fence('a\n```js\nx\n```').startsWith('````'));
});

test('펜스는 길이가 같고 여는 줄에만 정보 문자열을 붙인다', () => {
  assert.equal(fence('`````\n## 2026-11-28-T001', 'text'), '``````text\n`````\n## 2026-11-28-T001\n``````');
});

test('머리말은 구분선 사이에 필드 값을 YAML로 보존한다', () => {
  const fields = { title: '제목: 기록 #1', date: '2026-11-28', area: ['records'], related: [] };
  const result = frontmatter(fields);
  assert.ok(result.startsWith('---\n'));
  assert.ok(result.endsWith('\n---\n'));
  assert.deepEqual(parse(result.slice(4, -4)), fields);
});
