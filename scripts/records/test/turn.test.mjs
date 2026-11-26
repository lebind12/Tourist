import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { localDate } from '../lib/paths.mjs';
import { allocateTurnId, clearTurn, loadTurn, saveTurn } from '../lib/turn.mjs';

const execFileAsync = promisify(execFile);

function temporaryRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'records-turn-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('날짜별로 001부터 증가한다', (t) => {
  const root = temporaryRoot(t);
  assert.equal(allocateTurnId(root, '2026-11-28'), '2026-11-28-T001');
  assert.equal(allocateTurnId(root, '2026-11-28'), '2026-11-28-T002');
  assert.equal(allocateTurnId(root, '2026-11-29'), '2026-11-29-T001');
});

test('낡은 잠금은 회수한다', (t) => {
  const root = temporaryRoot(t);
  const lock = join(root, '.claude', 'state', 'records', 'lock');
  mkdirSync(lock, { recursive: true });
  const old = new Date(Date.now() - 20_000);
  utimesSync(lock, old, old);

  assert.equal(allocateTurnId(root, '2026-11-28'), '2026-11-28-T001');
});

test('새 잠금은 존중한다', (t) => {
  const root = temporaryRoot(t);
  const lock = join(root, '.claude', 'state', 'records', 'lock');
  mkdirSync(lock, { recursive: true });

  assert.throws(() => allocateTurnId(root, '2026-11-28'), /Timed out acquiring records lock/);
});

test('동시에 20번 발급해도 중복이 없다', async (t) => {
  const root = temporaryRoot(t);
  const turnModule = new URL('../lib/turn.mjs', import.meta.url);
  const script = `
    import { allocateTurnId } from ${JSON.stringify(turnModule.href)};
    console.log(allocateTurnId(process.argv[1], '2026-11-28'));
  `;
  const children = await Promise.all(Array.from({ length: 20 }, () =>
    execFileAsync(process.execPath, ['--input-type=module', '--eval', script, root])
  ));
  const ids = children.map(({ stdout }) => stdout.trim());
  assert.equal(new Set(ids).size, 20);
});

test('세션별 상태를 저장·로드·삭제한다', (t) => {
  const root = temporaryRoot(t);
  const st = {
    turnId: '2026-11-28-T001',
    date: '2026-11-28',
    startedAt: '2026-11-27T15:30:00Z',
    snapshot: { 'src/A.java': 'sha1' },
    captureDir: null,
  };

  saveTurn(root, 's1', st);
  assert.deepEqual(loadTurn(root, 's1'), st);
  assert.equal(loadTurn(root, 's2'), null);
  clearTurn(root, 's1');
  assert.equal(loadTurn(root, 's1'), null);
});

test('localDate는 Asia/Seoul 기준이다', () => {
  assert.equal(localDate(new Date('2026-11-27T15:30:00Z')), '2026-11-28');
});
