import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { parse } from 'yaml';
import { codePathspec, repoRoot } from '../records/lib/paths.mjs';
import { redact } from '../records/lib/redact.mjs';

const maxOutputBytes = 1024 * 1024;
const maxTimerMs = 2 ** 31 - 1;
const overallTimeout = '전체 시간 초과';
const defaultViewport = { width: 1280, height: 720 };
const autoOption = '--auto';

function remainingMs(deadline) {
  return Math.min(maxTimerMs, Math.max(0, Math.ceil(deadline - performance.now())));
}

function requireTime(deadline, reason) {
  const remaining = remainingMs(deadline);
  if (!remaining) throw new Error(reason);
  return remaining;
}

async function withinTime(operation, timeout, reason) {
  let timer;
  try {
    const limit = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(reason)), timeout);
    });
    return await Promise.race([operation, limit]);
  } finally {
    clearTimeout(timer);
  }
}

function git(root, args, deadline) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
    timeout: requireTime(deadline, overallTimeout),
    killSignal: 'SIGKILL',
  }).trim();
}

function gitState(root, deadline) {
  try {
    const dirty = git(root, ['status', '--porcelain', '--no-renames', '--untracked-files=all',
      '--', ...codePathspec], deadline) !== '';
    let commit = null;
    try {
      commit = git(root, ['rev-parse', '--verify', '-q', 'HEAD'], deadline);
    } catch (error) {
      if (error.status !== 1) throw error;
    }
    return { commit, dirty };
  } catch {
    return { commit: null, dirty: null };
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isText(value) {
  return typeof value === 'string' && value.trim() !== '';
}

function targetNameError(name) {
  if (name === autoOption) return '캡처 대상 이름 --auto는 CLI 예약어입니다.';
  if (!isText(name) || name === '.' || name === '..' || /[/\\\x00]/.test(name)) {
    return '캡처 대상 이름은 하나의 일반 경로 요소여야 합니다.';
  }
}

function targetError(target, seen) {
  const { name, type, timeout, auto, viewport, waitFor } = target;
  const nameError = targetNameError(name);
  if (nameError) return nameError;
  if (seen.has(name)) return '이름 중복';
  seen.add(name);
  if (timeout !== undefined && (!Number.isFinite(timeout) || timeout <= 0 || timeout * 1000 > maxTimerMs)) {
    return 'timeout은 타이머 범위 내의 양수(초)여야 합니다.';
  }
  if (auto !== undefined && typeof auto !== 'boolean') return 'auto는 불리언이어야 합니다.';
  if (type === 'command') return isText(target.run) ? undefined : 'command 대상에 run이 필요합니다.';
  if (type !== 'page') return '지원하지 않는 캡처 대상 유형';
  if (!isText(target.url)) return 'page 대상에 url이 필요합니다.';
  if (waitFor !== undefined && !isText(waitFor)) return 'waitFor는 CSS 선택자여야 합니다.';
  if (viewport !== undefined && (!isObject(viewport) ||
      ![viewport.width, viewport.height].every((size) => Number.isInteger(size) && size > 0))) {
    return 'viewport의 width와 height는 양의 정수여야 합니다.';
  }
}

export function loadTargets(path) {
  let parsed;
  try {
    parsed = parse(readFileSync(path, 'utf8'));
  } catch {
    return { targets: [], configError: 'targets 설정을 읽거나 해석할 수 없음' };
  }
  if (!Array.isArray(parsed?.targets)) {
    return { targets: [], configError: 'targets 설정이 배열이 아님' };
  }

  const seen = new Set();
  const targets = parsed.targets.map((target) => {
    if (!isObject(target)) {
      return { name: null, type: null, definition: {}, error: '대상 정의가 객체가 아님' };
    }
    const name = typeof target.name === 'string' ? target.name : null;
    const type = typeof target.type === 'string' ? target.type : null;
    const error = targetError(target, seen);
    try {
      const definition = JSON.parse(JSON.stringify(target, (_key, value) =>
        typeof value === 'string' ? redact(value) : value));
      return { name, type, definition, target, error };
    } catch {
      return { name, type, definition: {}, error: error ?? '대상 정의를 기록할 수 없음' };
    }
  });
  return { targets };
}

const detached = process.platform !== 'win32';
const activeCommands = new Set();
const activeCaptures = new Set();

function killCommand(child) {
  if (detached && child.pid) {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  } else {
    child.kill('SIGKILL');
  }
}

function terminateCommands() {
  for (const child of activeCommands) {
    try {
      killCommand(child);
    } catch {
      // A failed kill should not prevent cleanup of other commands.
    }
  }
  for (const savePartial of activeCaptures) savePartial();
  if (process.listenerCount('SIGTERM') === 1) process.exit(143);
}

function captureCommand(root, run, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(run, {
      cwd: root,
      shell: true,
      detached,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = [];
    const stderr = [];
    let bytesLeft = maxOutputBytes;
    let truncated = false;
    let timedOut = false;
    function collect(chunks, chunk) {
      const size = Math.min(bytesLeft, chunk.length);
      if (size) chunks.push(chunk.subarray(0, size));
      bytesLeft -= size;
      truncated ||= size < chunk.length;
    }
    child.stdout.on('data', (chunk) => collect(stdout, chunk));
    child.stderr.on('data', (chunk) => collect(stderr, chunk));
    activeCommands.add(child);

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        killCommand(child);
      } catch (error) {
        reject(error);
      }
    }, timeoutMs);

    child.once('error', reject);
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      activeCommands.delete(child);
      resolve({
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        code, signal, timedOut, truncated,
      });
    });
  });
}

function outputLine(text) {
  return text && !text.endsWith('\n') ? `${text}\n` : text;
}

async function recordCommand(root, outDir, target, deadline) {
  const { name, run, timeout = 120 } = target;
  const remaining = requireTime(deadline, overallTimeout);
  const timeoutMs = Math.ceil(timeout * 1000);
  const { stdout, stderr, code, signal, timedOut, truncated } =
    await captureCommand(root, run, Math.min(timeoutMs, remaining));
  const file = `${name}.txt`;
  const exit = code ?? signal;
  const streams = Buffer.from(outputLine(redact(stdout)) + outputLine(redact(stderr)));
  const text = new TextDecoder().decode(streams.subarray(0, maxOutputBytes), { stream: true });
  const truncation = truncated || streams.length > maxOutputBytes ? '[출력 잘림 (1 MiB)]\n' : '';
  writeFileSync(join(outDir, file), `$ ${redact(run)}\n${outputLine(text)}${truncation}exit ${exit}\n`);
  if (timedOut) {
    const reason = remaining <= timeoutMs ? overallTimeout : `시간 초과 (${timeout}초)`;
    return { file, status: 'failed', reason };
  }
  if (code !== 0) return { file, status: 'failed', reason: `exit ${exit}` };
  return { file, status: 'ok' };
}

async function recordPage(outDir, target, openBrowser, deadline) {
  const { name, url, viewport = defaultViewport, waitFor, timeout = 30 } = target;
  const targetDeadline = performance.now() + timeout * 1000;
  const timeLimit = Math.min(targetDeadline, deadline);
  const timeoutReason = deadline <= targetDeadline ? overallTimeout : `시간 초과 (${timeout}초)`;
  const timeLeft = () => requireTime(timeLimit, timeoutReason);
  let httpStatus;
  let openingPage;
  let page;
  try {
    const probeTimeout = Math.min(1500, timeLeft());
    let response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(probeTimeout) });
    } catch {
      if (probeTimeout < 1500 && !remainingMs(timeLimit)) {
        return { status: 'failed', reason: timeoutReason };
      }
      return { status: 'skipped', reason: redact(`응답 없음 (${url})`) };
    }
    await response.body?.cancel().catch(() => {});
    httpStatus = response.status;

    const browser = await openBrowser(timeLeft());
    const creationBudget = timeLeft();
    openingPage = browser.newPage({
      viewport,
      deviceScaleFactor: 1,
      colorScheme: 'light',
      locale: 'ko-KR',
      timezoneId: 'Asia/Seoul',
      reducedMotion: 'reduce',
    });
    page = await withinTime(openingPage, creationBudget, timeoutReason);
    const loaded = await page.goto(url, { timeout: timeLeft() });
    httpStatus = loaded?.status() ?? httpStatus;
    if (waitFor && httpStatus < 400) await page.locator(waitFor).first().waitFor({ timeout: timeLeft() });
    const file = `${name}.png`;
    await page.screenshot({
      path: join(outDir, file), fullPage: true, animations: 'disabled', timeout: timeLeft(),
    });
    if (httpStatus >= 400) return { file, status: 'failed', reason: `HTTP ${httpStatus}`, httpStatus };
    return { file, status: 'ok', httpStatus };
  } catch (error) {
    const reason = redact(error.message);
    if (httpStatus === undefined) return { status: 'failed', reason };
    const httpError = httpStatus >= 400 ? `HTTP ${httpStatus}: ` : '';
    return { status: 'failed', reason: httpError + reason, httpStatus };
  } finally {
    if (page) await page.close().catch(() => {});
    else void openingPage?.then((latePage) => latePage.close()).catch(() => {});
  }
}

async function recordTarget(root, outDir, entry, openBrowser, deadline) {
  if (entry.error) return { status: 'failed', reason: entry.error };
  const { target } = entry;
  try {
    return target.type === 'command'
      ? await recordCommand(root, outDir, target, deadline)
      : await recordPage(outDir, target, openBrowser, deadline);
  } catch (error) {
    return { status: 'failed', reason: redact(error.message) };
  }
}

export async function runCapture({ root, targetsPath, outDir, autoOnly, names, deadlineMs }) {
  const requested = new Set(names);
  for (const name of requested) {
    const nameError = targetNameError(name);
    if (nameError) throw new Error(nameError);
  }
  const deadline = performance.now() + (deadlineMs ?? Infinity);
  const capturedAt = new Date().toISOString();
  const { targets, configError } = loadTargets(targetsPath);
  const selected = targets.filter(({ name, target, error }) =>
    (!requested.size || requested.has(name)) && (!autoOnly || error || target.auto === true));
  if (!configError && requested.size) {
    const defined = new Set(targets.map(({ name }) => name));
    for (const name of requested) {
      if (!defined.has(name)) selected.push({ name, type: null, definition: {}, error: '정의 없음' });
    }
  }
  const meta = { capturedAt, ...gitState(root, deadline), targets: [] };
  if (configError) meta.configError = configError;
  mkdirSync(outDir, { recursive: true });

  let browser;
  async function openBrowser(timeout) {
    if (!browser?.isConnected()) browser = await chromium.launch({ timeout, handleSIGTERM: false });
    return browser;
  }
  const writeMeta = () => writeFileSync(join(outDir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  let terminated = false;
  function savePartial() {
    terminated = true;
    try {
      writeMeta();
    } catch {
      // The other captures and the hook's exit handler still need to run.
    }
  }
  // Hooks exit in their own listener, so flush meta and kill commands first.
  if (!activeCaptures.size) process.prependListener('SIGTERM', terminateCommands);
  activeCaptures.add(savePartial);
  try {
    for (const entry of selected) {
      const { name, type, definition } = entry;
      const skipReason = terminated ? 'SIGTERM' : !remainingMs(deadline) ? overallTimeout : null;
      const result = skipReason
        ? { status: 'skipped', reason: skipReason }
        : await recordTarget(root, outDir, entry, openBrowser, deadline);
      meta.targets.push({ name, type, definition, ...result });
    }
  } finally {
    await browser?.close().catch(() => {});
    activeCaptures.delete(savePartial);
    if (!activeCaptures.size) process.off('SIGTERM', terminateCommands);
  }

  writeMeta();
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
        autoOnly: args.includes(autoOption),
        names: args.filter((arg) => arg !== autoOption),
      });
      if (meta.configError || meta.targets.some(({ status }) => status === 'failed')) process.exitCode = 1;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
