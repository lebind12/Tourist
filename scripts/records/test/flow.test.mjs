import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { appendPrompt, appendResponse } from '../lib/conversation.mjs';
import { beginTurn, currentTurn, finishTurn, touchFiles } from '../lib/flow.mjs';
import { loadTurn, saveTurn } from '../lib/turn.mjs';

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'records-flow-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  const write = (path) => {
    const fullPath = join(root, path);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, 'changed');
  };
  const conversation = (turnId) =>
    readFileSync(join(root, 'docs/conversations', `${turnId.slice(0, 10)}.md`), 'utf8');
  return { root, write, conversation };
}

test('다른 세션이 바꾼 파일로는 막히지 않는다', async (t) => {
  const { root, write, conversation } = setup(t);
  const first = await beginTurn({ root, sessionId: 'a', agent: 'claude', prompt: 'x', tracksEdits: true });
  const second = await beginTurn({ root, sessionId: 'b', agent: 'codex', prompt: 'y', tracksEdits: true });
  write('src/B.java');
  touchFiles({ root, sessionId: 'b', paths: ['src/B.java'] });
  assert.equal((await finishTurn({ root, sessionId: 'a', response: 'ok', stopActive: false })).block, false);
  assert.equal((await finishTurn({ root, sessionId: 'b', response: 'ok', stopActive: false })).block, true);
  assert.match(conversation(first.turnId), new RegExp(`${first.turnId}[^]*### 응답[^]*${second.turnId}[^]*### 응답`));
});

test('tracksEdits가 false면 작업 트리 전체 변경으로 판정한다', async (t) => {
  const { root, write } = setup(t);
  await beginTurn({ root, sessionId: 'a', agent: 'claude', prompt: 'x', tracksEdits: false });
  write('src/A.java');
  const result = await finishTurn({ root, sessionId: 'a', response: 'ok', stopActive: false });
  assert.equal(result.block, true);
  assert.deepEqual(result.changedFiles, ['src/A.java']);
});

test('Orca 메시지는 별도 제목으로 남는다', async (t) => {
  const { root, conversation } = setup(t);
  const options = { root, sessionId: 'a', agent: 'claude', tracksEdits: true };
  const { turnId } = await beginTurn({ ...options, prompt: '──── From: X (worker_done) ────\n본문' });
  const doc = conversation(turnId);
  assert.match(doc, /### Orca 메시지\n/);
  assert.deepEqual(await beginTurn({ ...options, prompt: '──── From: Y ────\n추가 본문' }), {
    turnId, continued: true,
  });
  assert.match(conversation(turnId), /### Orca 메시지 \(추가\)\n/);
});

test('프롬프트가 null이면 안내 문구를 남긴다', async (t) => {
  const { root, conversation } = setup(t);
  const { turnId } = await beginTurn({ root, sessionId: 'a', agent: 'claude', prompt: null, tracksEdits: true });
  assert.match(conversation(turnId), /^> 프롬프트: Orca 작업 사양\(훅에서 받지 못함\)$/m);
});

test('제목에 에이전트와 모델이 들어간다', async (t) => {
  const { root, conversation } = setup(t);
  const { turnId } = await beginTurn({
    root, sessionId: 'a', agent: 'codex', model: 'gpt-6.2-sol', prompt: 'x', tracksEdits: false,
  });
  assert.match(conversation(turnId), /## \S+-T001 · \d{2}:\d{2} · codex\(gpt-6\.2-sol\)/);
  assert.equal(currentTurn({ root, sessionId: 'a' }), turnId);
});

test('에이전트 정보 없는 기존 대화 제목에도 응답을 붙인다', (t) => {
  const { root, conversation } = setup(t);
  const date = '2026-11-27';
  const turnId = `${date}-T001`;
  appendPrompt(root, date, turnId, '15:00', '요청');
  appendResponse(root, date, turnId, '응답');
  assert.match(conversation(turnId), /^## 2026-11-27-T001 · 15:00\n[^]*### 응답/m);
  assert.equal(conversation(turnId).match(/^## /gm).length, 1);
});

test('touchFiles는 절대 경로를 레포 상대 경로로 바꾼다', async (t) => {
  const { root, write } = setup(t);
  const options = { root, sessionId: 'a' };
  touchFiles({ ...options, paths: ['src/B.java'] });
  await beginTurn({ ...options, agent: 'claude', prompt: 'x', tracksEdits: true });
  await beginTurn({ ...options, sessionId: 'peer', agent: 'claude', prompt: 'y', tracksEdits: true });
  write('src/A.java');
  write('src/B.java');
  touchFiles({ ...options, paths: [join(root, 'src/A.java'), './src/A.java', '../src/B.java'] });
  const result = await finishTurn({ ...options, response: 'ok', stopActive: false });
  assert.deepEqual(result.changedFiles, ['src/A.java']);
});

test('Stop이 상태를 저장할 때 응답 대기 중 추가된 touch도 남긴다', async (t) => {
  const { root, write } = setup(t);
  const options = { root, sessionId: 'a' };
  await beginTurn({ ...options, agent: 'claude', prompt: 'x', tracksEdits: true });
  await beginTurn({ ...options, sessionId: 'peer', agent: 'claude', prompt: 'y', tracksEdits: true });
  const result = await finishTurn({ ...options, response: null, stopActive: false }, {
    async readTranscript() {
      write('src/A.java');
      touchFiles({ ...options, paths: ['src/A.java'] });
      return { text: '응답', lastLine: 2 };
    },
  });
  assert.deepEqual(result.changedFiles, ['src/A.java']);
  assert.deepEqual(loadTurn(root, 'a').touched, ['src/A.java']);
});

test('응답 기록 여부와 별개로 미차단 대화의 일지를 확인한다', async (t) => {
  const { root, write } = setup(t);
  const options = { root, sessionId: 'a' };
  await beginTurn({ ...options, agent: 'claude', prompt: 'x', tracksEdits: false });
  saveTurn(root, 'a', { ...loadTurn(root, 'a'), responseLogged: true });
  write('src/A.java');
  assert.equal((await finishTurn({ ...options, response: null, stopActive: false })).block, true);
});

test('같은 세션의 편집 훅이 겹쳐도 모든 경로를 기록한다', async (t) => {
  const { root, write } = setup(t);
  const options = { root, sessionId: 'a' };
  await beginTurn({ ...options, agent: 'claude', prompt: 'x', tracksEdits: true });
  const paths = ['src/A.java', 'src/B.java', 'src/C.java', 'src/D.java'];
  const moduleUrl = new URL('../lib/flow.mjs', import.meta.url).href;
  const run = promisify(execFile);
  await Promise.all(paths.map((path) => {
    write(path);
    const script = `
      import fs from 'node:fs';
      import { syncBuiltinESMExports } from 'node:module';
      import { touchFiles } from ${JSON.stringify(moduleUrl)};
      const read = fs.readFileSync;
      fs.readFileSync = (path, ...args) => {
        const value = read(path, ...args);
        if (typeof path === 'string' && path.endsWith(${JSON.stringify(join('turns', 'a.json'))})) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        }
        return value;
      };
      syncBuiltinESMExports();
      touchFiles(${JSON.stringify({ ...options, paths: [path] })});
    `;
    return run(process.execPath, ['--input-type=module', '-e', script]);
  }));
  const result = await finishTurn({ ...options, response: null, stopActive: false });
  assert.deepEqual(result.changedFiles, paths);
});
