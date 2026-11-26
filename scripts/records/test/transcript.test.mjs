import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { lastTurnResponse, turnResponse } from '../lib/transcript.mjs';

function message(type, content, flags) {
  return { type, message: { content }, ...flags };
}

function text(value) {
  return [{ type: 'text', text: value }];
}

function transcript(t, entries, tail = '') {
  const root = mkdtempSync(join(tmpdir(), 'records-transcript-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, 'session.jsonl');
  writeFileSync(path, `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n${tail}`);
  return path;
}

test('마지막 프롬프트 이후 메인 스레드 텍스트만 모은다', (t) => {
  const fx = transcript(t, [
    message('user', text('첫 질문')),
    message('assistant', text('A1')),
    message('user', text('둘째')),
    message('assistant', [{ type: 'thinking', thinking: '생각' }]),
    message('assistant', [{ type: 'tool_use', id: 'tool-1', name: 'Read', input: {} }]),
    message('user', [{ type: 'tool_result', tool_use_id: 'tool-1', content: '도구 결과' }]),
    message('assistant', text('B1'), { isSidechain: true }),
    message('assistant', text('B2')),
    message('assistant', text('B3')),
  ]);
  assert.deepEqual(turnResponse(fx, 3), { text: 'B2\n\nB3', lastLine: 8 });
});

test('isMeta 사용자 항목은 프롬프트로 보지 않는다', (t) => {
  const fx = transcript(t, [
    message('user', '질문'),
    message('assistant', text('B2')),
    message('user', text('메타데이터'), { isMeta: true }),
    message('assistant', text('B3')),
  ]);
  assert.equal(turnResponse(fx).text, 'B2\n\nB3');
});

test('아직 쓰는 중인 마지막 JSONL 줄은 무시한다', (t) => {
  const fx = transcript(t, [
    message('user', '질문'),
    message('assistant', text('완성된 응답')),
  ], '{"type":"assistant"');
  assert.equal(turnResponse(fx, 1).text, '완성된 응답');
});

test('파일이 없으면 빈 문자열', () => assert.equal(lastTurnResponse('/nope.jsonl'), ''));
