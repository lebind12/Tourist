import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { linesOutsideFences } from './devlog.mjs';
import { fence, frontmatter } from './markdown.mjs';
import { stateDir } from './paths.mjs';
import { redact } from './redact.mjs';

function acquireLock(path) {
  const deadline = performance.now() + 2000;
  const waitBuffer = new Int32Array(new SharedArrayBuffer(4));
  while (true) {
    try {
      mkdirSync(path);
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }

    try {
      if (Date.now() - statSync(path).mtimeMs > 10_000) {
        rmdirSync(path);
        continue;
      }
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }

    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error(`Timed out acquiring conversation lock: ${path}`);
    Atomics.wait(waitBuffer, 0, 0, Math.min(10, remaining));
  }
}

function readConversation(path, date) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return frontmatter({
      title: `${date} 대화 원문`,
      date,
      type: 'conversation',
      area: ['records'],
      status: 'accepted',
      related: [],
    });
  }
}

function updateConversation(root, date, update) {
  const path = join(root, 'docs', 'conversations', `${date}.md`);
  const lock = join(stateDir(root), `conversation-${date}.lock`);
  mkdirSync(dirname(path), { recursive: true });
  mkdirSync(dirname(lock), { recursive: true });
  acquireLock(lock);
  try {
    const contents = readConversation(path, date);
    const updated = update(contents);
    if (updated === contents) return;

    const temporary = `${path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temporary, updated);
      renameSync(temporary, path);
    } finally {
      rmSync(temporary, { force: true });
    }
  } finally {
    rmdirSync(lock);
  }
}

export function appendPrompt(root, date, turnId, time, prompt) {
  const body = fence(redact(prompt), 'text');
  updateConversation(root, date, (contents) =>
    `${contents.trimEnd()}\n\n## ${turnId} · ${time}\n\n### 사용자\n${body}\n`);
}

export function appendResponse(root, date, turnId, response, note) {
  const heading = '### 응답';
  const body = `${note ? `> ${note}\n\n` : ''}${heading}\n${fence(redact(response), 'markdown')}\n`;
  appendToTurn(root, date, turnId, body, heading);
}

export function appendAdditionalPrompt(root, date, turnId, prompt) {
  appendToTurn(root, date, turnId, `### 사용자 (추가)\n${fence(redact(prompt), 'text')}\n`);
}

export function appendContinuedResponse(root, date, turnId, response) {
  appendToTurn(root, date, turnId, `### 응답 (이어서)\n${fence(redact(response), 'markdown')}\n`);
}

export function appendAbandonedTurn(root, date, turnId) {
  const note = '> 대화가 정상 종료되지 않음';
  appendToTurn(root, date, turnId, `${note}\n`, note);
}

function appendToTurn(root, date, turnId, body, uniqueHeading) {
  updateConversation(root, date, (contents) => {
    const lines = contents.split('\n');
    let inTurn = false;
    let end = lines.length;
    for (const [index, line] of linesOutsideFences(lines)) {
      if (inTurn && line.trimEnd() === uniqueHeading) return contents;
      if (!/^## \d{4}-\d{2}-\d{2}-T\d+(?: · \d{2}:\d{2})?\s*$/.test(line)) continue;
      if (inTurn) {
        end = index;
        break;
      }
      const [heading] = line.trimEnd().split(' · ');
      inTurn = heading === `## ${turnId}`;
    }

    if (!inTurn) return `${contents.trimEnd()}\n\n## ${turnId}\n\n${body}`;
    const before = lines.slice(0, end).join('\n').trimEnd();
    const after = lines.slice(end).join('\n');
    return `${before}\n\n${body}${after ? `\n${after}` : ''}`;
  });
}
