import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const date = '2026-11-28';
const turnId = `${date}-T001`;

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'records-changes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('캡처 대상이 없으면 비교 문서를 만들지 않는다', async (t) => {
  const root = setup(t);
  const { writeChangeDoc } = await import('../lib/changes.mjs');
  const write = (before, after) => writeChangeDoc(root, {
    date, turnId, prompt: '요청', changedFiles: ['src/A.java'],
    before: { targets: before }, after: { targets: after },
  });
  assert.equal(write([], []), null);
  const ok = { name: 'page', type: 'page', file: 'page.png', status: 'ok', definition: {} };
  assert.equal(write([ok], [{ ...ok, status: 'failed' }]), null);
  assert.equal(existsSync(join(root, 'docs/changes')), false);
});

test('페이지 전후를 나란히 링크하고 서로 다른 정의와 가려진 요청을 표시한다', async (t) => {
  const root = setup(t);
  const { writeChangeDoc } = await import('../lib/changes.mjs');
  const page = { name: '예약 페이지', type: 'page', status: 'ok', file: '예약 페이지.png' };
  const path = writeChangeDoc(root, {
    date, turnId,
    prompt: `token=synthetic-secret ${'가'.repeat(300)} 잘림`,
    changedFiles: ['src/A.java'],
    before: { targets: [{ ...page, definition: { url: 'http://localhost/before' } }] },
    after: { targets: [{ ...page, definition: { url: 'http://localhost/after' } }] },
  });
  const doc = readFileSync(path, 'utf8');
  assert.match(doc, /type: change/);
  assert.match(doc, /docs\/conversations\/2026-11-28\.md/);
  assert.match(doc, /token=\[REDACTED\]/);
  assert.doesNotMatch(doc, /synthetic-secret|잘림/);
  assert.match(doc, /## 예약 페이지\n[\s\S]*조건 다름[\s\S]*\| 전 \| 후 \|/);
  assert.match(doc, /\.\.\/assets\/captures\/2026-11-28\/T001\/before\/[^\s]+\.png/);
  assert.match(doc, /\.\.\/assets\/captures\/2026-11-28\/T001\/after\/[^\s]+\.png/);
  assert.match(doc, /\.\.\/devlog\/2026-11-28\.md#2026-11-28-t001/);
});

test('정의가 같은 페이지와 명령은 조건 차이 없이 각각 표와 펜스로 비교한다', async (t) => {
  const root = setup(t);
  const { writeChangeDoc } = await import('../lib/changes.mjs');
  const page = { name: '페이지', type: 'page', status: 'ok', file: 'page.png', definition: { url: 'http://localhost' } };
  const command = { name: '명령', type: 'command', status: 'ok', file: 'check.txt', definition: { run: 'echo ok' } };
  for (const phase of ['before', 'after']) {
    const directory = join(root, 'docs/assets/captures', date, 'T001', phase);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, command.file), `체크 ${phase}\n`);
  }
  const path = writeChangeDoc(root, {
    date, turnId, prompt: '요청', changedFiles: [],
    before: { targets: [page, command] },
    after: { targets: [{ ...page, definition: { ...page.definition } }, command] },
  });
  const doc = readFileSync(path, 'utf8');
  assert.doesNotMatch(doc, /조건 다름/);
  assert.match(doc, /## 페이지\n\n\| 전 \| 후 \|/);
  assert.match(doc, /## 명령\n\n### 전\n\n```text\n체크 before\n```\n\n### 후\n\n```text\n체크 after\n```/);
});

test('대상 이름의 문법 문자와 줄바꿈은 문서 구조를 바꾸지 않는다', async (t) => {
  const root = setup(t);
  const { writeChangeDoc } = await import('../lib/changes.mjs');
  const target = { name: '[링크]*`\n## 다음', type: 'page', status: 'ok', file: 'page (1)|.png', definition: {} };
  const path = writeChangeDoc(root, {
    date, turnId, prompt: '요청', changedFiles: [],
    before: { targets: [target] }, after: { targets: [target] },
  });
  const doc = readFileSync(path, 'utf8');
  assert.ok(doc.includes('## \\[링크\\]\\*\\` \\#\\# 다음\n'));
  assert.doesNotMatch(doc, /^## 다음/m);
  assert.match(doc, /page%20%281%29%7C\.png/);
});

test('대상 이름은 마크다운 문법 문자만 이스케이프한다', async (t) => {
  const root = setup(t);
  const { writeChangeDoc } = await import('../lib/changes.mjs');
  const headings = [
    ['npm-test.v2', 'npm-test.v2'],
    ['npm_test__v2', 'npm_test__v2'],
    ['[x]*', '\\[x\\]\\*'],
    ['_강조_', '\\_강조\\_'],
    ['first _ second', 'first _ second'],
    ['# C# | <x>', '\\# C# \\| \\<x\\>'],
    ['release #', 'release \\#'],
    ['a\\*b~~c~~', 'a\\\\\\*b\\~\\~c\\~\\~'],
  ];
  const targets = headings.map(([name], index) => ({
    name, type: 'page', status: 'ok', file: `page-${index}.png`, definition: {},
  }));
  const path = writeChangeDoc(root, {
    date, turnId, prompt: '요청', changedFiles: [],
    before: { targets }, after: { targets },
  });
  const doc = readFileSync(path, 'utf8');
  for (const [, heading] of headings) assert.ok(doc.includes(`## ${heading}\n`), heading);
});

test('프롬프트의 300번째 글자가 서로게이트 쌍이면 온전히 남긴다', async (t) => {
  const root = setup(t);
  const { writeChangeDoc } = await import('../lib/changes.mjs');
  const target = { name: '페이지', type: 'page', status: 'ok', file: 'page.png', definition: {} };
  const excerpt = `${'가'.repeat(299)}🧳`;
  const path = writeChangeDoc(root, {
    date, turnId, prompt: `${excerpt} 잘림`, changedFiles: [],
    before: { targets: [target] }, after: { targets: [target] },
  });
  const doc = readFileSync(path, 'utf8');
  assert.equal(doc.match(/## 요청\n\n```text\n([^\n]+)\n```/)?.[1], excerpt);
});
