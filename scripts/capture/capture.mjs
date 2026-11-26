import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { parse } from 'yaml';
import { repoRoot } from '../records/lib/paths.mjs';

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

function gitState(root) {
  const dirty = git(root, ['status', '--porcelain', '--untracked-files=normal']) !== '';
  let commit = null;
  try {
    commit = git(root, ['rev-parse', '--verify', '-q', 'HEAD']);
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  return { commit, dirty };
}

function captureCommand(root, run, timeout) {
  return new Promise((resolve, reject) => {
    const detached = process.platform !== 'win32';
    const child = spawn(run, {
      cwd: root,
      shell: true,
      detached,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });

    const timer = setTimeout(() => {
      timedOut = true;
      // Killing the shell alone can leave commands running with its output pipes open.
      if (detached && child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') reject(error);
        }
      } else {
        child.kill('SIGKILL');
      }
    }, timeout * 1000);

    child.once('error', reject);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code, signal, timedOut });
    });
  });
}

function outputLine(text) {
  return text && !text.endsWith('\n') ? `${text}\n` : text;
}

async function recordCommand(root, outDir, target) {
  const { name, run, timeout = 120 } = target;
  const { stdout, stderr, code, signal, timedOut } = await captureCommand(root, run, timeout);
  const file = `${name}.txt`;
  const exit = code ?? signal;
  writeFileSync(join(outDir, file), `$ ${run}\n${outputLine(stdout)}${outputLine(stderr)}exit ${exit}\n`);
  if (timedOut) return { file, status: 'failed', reason: `시간 초과 (${timeout}초)` };
  if (code !== 0) return { file, status: 'failed', reason: `exit ${exit}` };
  return { file, status: 'ok' };
}

async function recordPage(outDir, target, openBrowser) {
  const { name, url, viewport, waitFor, timeout = 30 } = target;
  let response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(1500) });
  } catch {
    return { status: 'skipped', reason: `응답 없음 (${url})` };
  }
  await response.body?.cancel();

  const browser = await openBrowser();
  const page = await browser.newPage({ viewport });
  const deadline = performance.now() + timeout * 1000;
  const remaining = () => {
    const ms = deadline - performance.now();
    if (ms <= 0) throw new Error(`시간 초과 (${timeout}초)`);
    return ms;
  };
  try {
    await page.goto(url, { timeout: remaining() });
    if (waitFor) await page.locator(waitFor).first().waitFor({ timeout: remaining() });
    const file = `${name}.png`;
    await page.screenshot({ path: join(outDir, file), fullPage: true, timeout: remaining() });
    return { file, status: 'ok' };
  } finally {
    await page.close();
  }
}

async function recordTarget(root, outDir, target, openBrowser) {
  const { name, type } = target;
  let result;
  try {
    if (typeof name !== 'string' || !name || /[/\\\x00]/.test(name)) {
      throw new Error('캡처 대상 이름은 파일 이름으로 사용할 수 있어야 합니다.');
    }
    if (type === 'command') {
      result = await recordCommand(root, outDir, target);
    } else if (type === 'page') {
      result = await recordPage(outDir, target, openBrowser);
    } else {
      throw new Error(`지원하지 않는 캡처 대상 유형 (${type})`);
    }
  } catch (error) {
    result = { status: 'failed', reason: error.message };
  }
  return { name, type, ...result };
}

export async function runCapture({ root, targetsPath, outDir, autoOnly, names }) {
  const { targets } = parse(readFileSync(targetsPath, 'utf8'));
  const selected = targets.filter((target) =>
    (!autoOnly || target.auto === true) && (!names?.length || names.includes(target.name)));
  const meta = { capturedAt: new Date().toISOString(), ...gitState(root), targets: [] };
  mkdirSync(outDir, { recursive: true });

  let browserLaunch;
  let browser;
  async function openBrowser() {
    browser = await (browserLaunch ??= chromium.launch());
    return browser;
  }
  try {
    for (const target of selected) {
      meta.targets.push(await recordTarget(root, outDir, target, openBrowser));
    }
  } finally {
    await browser?.close();
  }

  writeFileSync(join(outDir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  return meta;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [outDir, ...args] = process.argv.slice(2);
  if (!outDir) {
    console.error('Usage: node scripts/capture/capture.mjs <outDir> [--auto] [name...]');
    process.exitCode = 1;
  } else {
    const root = repoRoot();
    try {
      const meta = await runCapture({
        root,
        targetsPath: join(root, 'scripts/capture/targets.yaml'),
        outDir: resolve(outDir),
        autoOnly: args.includes('--auto'),
        names: args.filter((arg) => arg !== '--auto'),
      });
      if (meta.targets.some(({ status }) => status === 'failed')) process.exitCode = 1;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
