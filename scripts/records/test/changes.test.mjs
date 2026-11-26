import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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
