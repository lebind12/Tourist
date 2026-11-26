import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { diffSnapshots, snapshot } from '../lib/snapshot.mjs';

function setupRepo(t) {
  const repo = mkdtempSync(join(tmpdir(), 'records-snapshot-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));

  function write(path, content = 'initial') {
    const file = join(repo, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }

  execFileSync('git', ['init', '--quiet'], { cwd: repo });
  write('.gitignore', 'node_modules/\n');
  write('README.md');
  write('old.txt');
  execFileSync('git', ['add', '.'], { cwd: repo });
  return { repo, write };
}

test('docs/와 .claude/state/ 변경은 무시한다', (t) => {
  const { repo, write } = setupRepo(t);
  const a = snapshot(repo);
  write('docs/x.md');
  write('.claude/state/y');
  assert.deepEqual(diffSnapshots(a, snapshot(repo)), []);
});

test('코드 추가·수정·삭제를 잡는다', (t) => {
  const { repo, write } = setupRepo(t);
  const a = snapshot(repo);
  write('src/A.java');
  write('README.md', 'modified');
  rmSync(join(repo, 'old.txt'));
  assert.deepEqual(diffSnapshots(a, snapshot(repo)), ['README.md', 'old.txt', 'src/A.java']);
});

test('.gitignore 대상은 무시한다', (t) => {
  const { repo, write } = setupRepo(t);
  const a = snapshot(repo);
  write('node_modules/x');
  assert.deepEqual(diffSnapshots(a, snapshot(repo)), []);
});

test('개행·한글이 들어간 경로와 파일 내용의 SHA-1을 기록한다', (t) => {
  const { repo, write } = setupRepo(t);
  write('소스\n파일.js', 'abc');
  assert.equal(snapshot(repo)['소스\n파일.js'], 'a9993e364706816aba3e25717850c26c9cd0d89d');
});
