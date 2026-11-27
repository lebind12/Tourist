import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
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

test('autoOnly에서도 잘못된 auto 값은 실패 사유를 남긴다', async (t) => {
  const options = setup(t, [{ name: 'invalid', type: 'command', run: 'echo ignored', auto: 'yes' }]);
  const meta = await runCapture({ ...options, autoOnly: true });
  assert.equal(meta.targets[0].status, 'failed');
  assert.equal(meta.targets[0].reason, 'auto는 불리언이어야 합니다.');
  assert.equal(existsSync(join(options.outDir, 'invalid.txt')), false);
});

test('서버가 안 떠 있으면 page는 skipped', async (t) => {
  const options = setup(t, [{ name: 'offline', type: 'page', url: 'http://127.0.0.1:59999/' }]);
  const m = await runCapture(options);
  assert.equal(m.targets[0].status, 'skipped');
  assert.match(m.targets[0].reason, /응답 없음/);
});

async function serve(t, handler) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return `http://127.0.0.1:${server.address().port}/`;
}

test('page 대상은 PNG를 남긴다', async (t) => {
  const url = await serve(t, (_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><main id="ready">캡처</main>');
  });
  const options = setup(t, [{
    name: 'page',
    type: 'page',
    url,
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

  for (const dir of ['docs', '.claude/state']) {
    mkdirSync(join(options.root, dir), { recursive: true });
    writeFileSync(join(options.root, dir, 'untracked.txt'), 'recorded output');
  }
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

test('빈 파일, 배열이 아닌 targets, 잘못된 YAML은 meta에 설정 오류를 남긴다', async (t) => {
  const options = setup(t, []);
  for (const yaml of ['', 'targets: {}', 'targets: [']) {
    writeFileSync(options.targetsPath, yaml);
    const meta = await runCapture(options);
    assert.deepEqual(meta.targets, []);
    assert.match(meta.configError, /targets/);
    assert.deepEqual(JSON.parse(readFileSync(join(options.outDir, 'meta.json'), 'utf8')), meta);
  }
});

test('잘못된 정의, 이름 중복, 잘못된 timeout은 뒤의 정상 대상을 막지 않는다', async (t) => {
  const valid = { name: 'first', type: 'command', run: 'echo first', auto: true };
  const zero = { name: 'zero', type: 'command', run: 'echo invalid', auto: true, timeout: 0 };
  const string = { ...zero, name: 'string', timeout: '1' };
  const negative = { ...zero, name: 'negative', timeout: -1 };
  const options = setup(t, [
    null, [], valid, { ...valid, run: 'echo overwrite' }, zero, string, negative,
    { ...valid, name: 'last' },
  ]);
  const meta = await runCapture({ ...options, autoOnly: true });
  assert.deepEqual(meta.targets.map(({ status }) => status),
    ['failed', 'failed', 'ok', 'failed', 'failed', 'failed', 'failed', 'ok']);
  assert.match(meta.targets[0].reason, /대상 정의가 객체가 아님/);
  assert.deepEqual(meta.targets[2].definition, valid);
  assert.match(meta.targets[3].reason, /이름 중복/);
  for (const target of meta.targets.slice(4, 7)) assert.match(target.reason, /timeout/);
  assert.match(readFileSync(join(options.outDir, 'first.txt'), 'utf8'), /^\$ echo first\nfirst$/m);
});

test('Git이 실패해도 대상은 찍고 메타데이터의 Git 값은 null이다', async (t) => {
  const options = setup(t, [{ name: 'echo', type: 'command', run: 'echo ok' }]);
  rmSync(join(options.root, '.git'), { recursive: true });
  const meta = await runCapture(options);
  assert.equal(meta.commit, null);
  assert.equal(meta.dirty, null);
  assert.equal(meta.targets[0].status, 'ok');
});

test('첫 커밋 전 저장소는 commit만 null이고 dirty를 판정한다', async (t) => {
  const meta = await runCapture(setup(t, []));
  assert.equal(meta.commit, null);
  assert.equal(meta.dirty, true);
});

test('명령 헤더와 stdout·stderr의 비밀값을 가리고 메타데이터에도 남기지 않는다', async (t) => {
  const secret = 'sk-ant-api03-abcdefghijklmnopqrstuv';
  const password = 'capture-test-password';
  const options = setup(t, [{
    name: 'secret',
    type: 'command',
    run: `echo ${secret}; echo password=${password} >&2`,
  }]);
  const meta = await runCapture(options);
  const log = readFileSync(join(options.outDir, 'secret.txt'), 'utf8');
  assert.match(log, /\n\[REDACTED\]\npassword=\[REDACTED\]\nexit 0/);
  for (const output of [log, JSON.stringify(meta)]) {
    assert.ok(!output.includes(secret));
    assert.ok(!output.includes(password));
  }
});

test('명령 출력 상한은 stdout과 stderr에 합쳐서 적용한다', async (t) => {
  const options = setup(t, [{
    name: 'large',
    type: 'command',
    run: `"${process.execPath}" -e 'process.stdout.write("x".repeat(800000)); process.stderr.write("y".repeat(800000))'`,
  }]);
  const meta = await runCapture(options);
  const log = readFileSync(join(options.outDir, 'large.txt'), 'utf8');
  assert.equal(meta.targets[0].status, 'ok');
  assert.ok(log.includes('x'.repeat(100)));
  assert.ok(Buffer.byteLength(log) < 1_049_000);
  assert.match(log, /잘림.*\nexit 0/);
});

test('전체 기한은 실행 중 명령을 멈추고 뒤의 대상은 건너뛴다', async (t) => {
  const options = setup(t, [
    { name: 'slow', type: 'command', run: 'sleep 3', timeout: 1 },
    { name: 'later', type: 'command', run: 'echo should-not-run' },
  ]);
  const meta = await runCapture({ ...options, deadlineMs: 300 });
  assert.deepEqual(meta.targets.map(({ status, reason }) => [status, reason]),
    [['failed', '전체 시간 초과'], ['skipped', '전체 시간 초과']]);
  assert.ok(!existsSync(join(options.outDir, 'later.txt')));
});

test('여러 페이지는 Chromium 하나를 쓰고 HTTP 상태와 timeout을 구분한다', async (t) => {
  let environment;
  const url = await serve(t, (request, response) => {
    if (request.url.startsWith('/env?')) {
      environment = new URL(request.url, 'http://localhost').searchParams;
      response.writeHead(204).end();
      return;
    }
    response.writeHead(request.url === '/error' ? 500 : 200, { 'Content-Type': 'text/html' });
    response.end(`<!doctype html><main>Capture</main><script>
      const query = new URLSearchParams({
        locale: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        pixels: window.devicePixelRatio,
        light: matchMedia('(prefers-color-scheme: light)').matches,
        motion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      });
      const request = new XMLHttpRequest();
      request.open('GET', '/env?' + query, false);
      request.send();
    </script>`);
  });
  const launch = chromium.launch.bind(chromium);
  const launches = t.mock.method(chromium, 'launch', (options) => launch(options));
  const options = setup(t, [
    { name: 'ok', type: 'page', url },
    { name: 'missing', type: 'page', url, waitFor: '#never-appears', timeout: 0.3 },
    { name: 'error', type: 'page', url: url + 'error' },
  ]);
  const meta = await runCapture({ ...options, deadlineMs: 10_000 });
  assert.equal(launches.mock.callCount(), 1);
  assert.ok(launches.mock.calls[0].arguments[0].timeout <= 10_000);
  assert.deepEqual(meta.targets.map(({ status, httpStatus }) => [status, httpStatus]),
    [['ok', 200], ['failed', 200], ['failed', 500]]);
  assert.match(meta.targets[1].reason, /never-appears/);
  assert.match(meta.targets[2].reason, /HTTP 500/);
  const png = readFileSync(join(options.outDir, 'ok.png'));
  assert.equal(png.readUInt32BE(16), 1280);
  assert.equal(png.readUInt32BE(20), 720);
  assert.deepEqual(Object.fromEntries(environment), {
    locale: 'ko-KR', timezone: 'Asia/Seoul', pixels: '1', light: 'true', motion: 'true',
  });
});

function setupCli(t, targets) {
  const options = setup(t, targets);
  const targetsDir = join(options.root, 'scripts/capture');
  mkdirSync(targetsDir, { recursive: true });
  writeFileSync(join(targetsDir, 'targets.yaml'), stringify({ targets }));
  const script = fileURLToPath(new URL('../../capture/capture.mjs', import.meta.url));
  return { ...options, args: [script, options.outDir], env: { ...process.env, RECORDS_ROOT: options.root } };
}

test('CLI는 성공하면 0, 정의되지 않은 이름을 지정하면 1을 반환한다', (t) => {
  const cli = setupCli(t, [{ name: 'present', type: 'command', run: 'echo ok', auto: true }]);
  assert.equal(spawnSync(process.execPath, [...cli.args, '--auto', 'present'], { env: cli.env }).status, 0);
  assert.equal(spawnSync(process.execPath, [...cli.args, 'unknown'], { env: cli.env }).status, 1);
  const { targets } = JSON.parse(readFileSync(join(cli.outDir, 'meta.json'), 'utf8'));
  assert.equal(targets[0].name, 'unknown');
  assert.equal(targets[0].status, 'failed');
  assert.equal(targets[0].reason, '정의 없음');
});

test('CLI는 특수 경로 요소를 대상 이름으로 받으면 출력 경로에 쓰기 전에 거부한다', (t) => {
  const cli = setupCli(t, ['.', '..'].map((name) => ({ name, type: 'command', run: 'echo demo' })));
  const automatic = join(cli.outDir, 'before');
  const manual = join(cli.outDir, 'manual');
  mkdirSync(automatic, { recursive: true });
  writeFileSync(join(automatic, 'meta.json'), 'automatic meta\n');

  const results = ['.', '..'].map((name) =>
    spawnSync(process.execPath, [cli.args[0], `${manual}/${name}/before`, name],
      { env: cli.env, encoding: 'utf8' }));
  assert.deepEqual(results.map(({ status }) => status), [1, 1]);
  for (const { stderr } of results) assert.match(stderr, /캡처 대상 이름/);
  assert.equal(existsSync(manual), false);
  assert.deepEqual(readdirSync(automatic), ['meta.json']);
  assert.equal(readFileSync(join(automatic, 'meta.json'), 'utf8'), 'automatic meta\n');
});

test('CLI는 --auto를 옵션으로 유지하며 같은 이름의 대상 정의는 실패로 기록한다', (t) => {
  const cli = setupCli(t, [
    { name: '--auto', type: 'command', run: 'echo reserved', auto: true },
    { name: 'automatic', type: 'command', run: 'echo automatic', auto: true },
    { name: 'manual', type: 'command', run: 'echo manual', auto: false },
  ]);
  const { status } = spawnSync(process.execPath, [...cli.args, '--auto'], { env: cli.env });
  assert.equal(status, 1);
  const { targets } = JSON.parse(readFileSync(join(cli.outDir, 'meta.json'), 'utf8'));
  assert.deepEqual(targets.map(({ name, status }) => [name, status]), [
    ['--auto', 'failed'],
    ['automatic', 'ok'],
  ]);
  assert.match(targets[0].reason, /예약/);
  assert.deepEqual(readdirSync(cli.outDir).sort(), ['automatic.txt', 'meta.json']);
});

test('SIGTERM은 실행 중인 명령의 자식이 계속 작업하지 않도록 정리한다', {
  skip: process.platform === 'win32', timeout: 8000,
}, async (t) => {
  const cli = setupCli(t, [{
    name: 'first',
    type: 'command',
    run: 'echo captured',
  }, {
    name: 'slow',
    type: 'command',
    run: '(touch started; sleep 1; touch leaked) & wait',
  }]);
  const child = spawn(process.execPath, cli.args, { env: cli.env, stdio: 'ignore' });
  t.after(() => child.kill());
  const closed = once(child, 'close');
  const started = join(cli.root, 'started');
  for (let attempt = 0; attempt < 100 && !existsSync(started); attempt++) await delay(20);
  assert.ok(existsSync(started));
  child.kill('SIGTERM');
  assert.deepEqual(await closed, [143, null]);
  const meta = JSON.parse(readFileSync(join(cli.outDir, 'meta.json'), 'utf8'));
  assert.equal(meta.targets[0].name, 'first');
  assert.equal(meta.targets[0].status, 'ok');
  await delay(1100);
  assert.ok(!existsSync(join(cli.root, 'leaked')));
});
