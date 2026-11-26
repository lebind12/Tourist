import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { stringify } from 'yaml';
import { runCapture } from '../../capture/capture.mjs';

function setup(t, targets) {
  const workspace = mkdtempSync(join(tmpdir(), 'records-capture-'));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  const root = join(workspace, 'repo');
  const outDir = join(workspace, 'out');
  const targetsPath = join(root, 'targets.yaml');
  mkdirSync(root);
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '--quiet');
  writeFileSync(targetsPath, stringify({ targets }));
  return { root, outDir, targetsPath, autoOnly: false, git };
}

test('command 대상은 출력과 종료 코드를 텍스트로 남긴다', async (t) => {
  const options = setup(t, [{ name: 'echo', type: 'command', run: 'echo 안녕', auto: true }]);
  const m = await runCapture({ ...options, autoOnly: true });
  assert.equal(m.targets[0].status, 'ok');
  assert.match(readFileSync(join(options.outDir, 'echo.txt'), 'utf8'), /\$ echo 안녕\n안녕\n[\s\S]*exit 0/);
});

test('autoOnly면 auto가 아닌 대상은 건너뛴다', async (t) => {
  const options = setup(t, [
    { name: 'manual', type: 'command', run: 'echo manual' },
    { name: 'auto', type: 'command', run: 'echo automatic', auto: true },
  ]);
  const m = await runCapture({ ...options, autoOnly: true });
  assert.equal(m.targets.length, 1);
  assert.equal(m.targets[0].name, 'auto');
});

test('서버가 안 떠 있으면 page는 skipped', async (t) => {
  const options = setup(t, [{ name: 'offline', type: 'page', url: 'http://127.0.0.1:59999/' }]);
  const m = await runCapture(options);
  assert.equal(m.targets[0].status, 'skipped');
  assert.match(m.targets[0].reason, /응답 없음/);
});

test('page 대상은 PNG를 남긴다', async (t) => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><main id="ready">캡처</main>');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const options = setup(t, [{
    name: 'page',
    type: 'page',
    url: `http://127.0.0.1:${server.address().port}/`,
    viewport: { width: 640, height: 480 },
    waitFor: '#ready',
  }]);
  const m = await runCapture(options);
  assert.equal(m.targets[0].status, 'ok');
  const png = readFileSync(join(options.outDir, 'page.png'));
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});

test('command 시간 초과는 failed', async (t) => {
  const options = setup(t, [{ name: 'slow', type: 'command', run: 'sleep 5', timeout: 1 }]);
  const m = await runCapture(options);
  assert.equal(m.targets[0].status, 'failed');
});

test('meta.json에 commit·dirty가 기록된다', async (t) => {
  const options = setup(t, []);
  options.git('add', 'targets.yaml');
  options.git('-c', 'user.name=Capture Test', '-c', 'user.email=capture@example.test',
    'commit', '--quiet', '-m', 'test fixture');
  const commit = options.git('rev-parse', 'HEAD');
  const readMeta = () => JSON.parse(readFileSync(join(options.outDir, 'meta.json'), 'utf8'));

  assert.deepEqual(readMetaAfter(await runCapture(options)), { commit, dirty: false });
  writeFileSync(join(options.root, 'untracked.txt'), 'new file');
  assert.deepEqual(readMetaAfter(await runCapture(options)), { commit, dirty: true });

  function readMetaAfter(result) {
    const meta = readMeta();
    assert.deepEqual(meta, result);
    return { commit: meta.commit, dirty: meta.dirty };
  }
});

test('대상이 없으면 빈 targets로 meta만 남긴다', async (t) => {
  const options = setup(t, []);
  const m = await runCapture(options);
  assert.deepEqual(m.targets, []);
  assert.deepEqual(readdirSync(options.outDir), ['meta.json']);
});
