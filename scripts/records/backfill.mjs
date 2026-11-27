import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { promptSection } from './lib/conversation.mjs';
import { fence, frontmatter } from './lib/markdown.mjs';
import { localTime } from './lib/paths.mjs';
import { redact } from './lib/redact.mjs';
import { writeAtomically } from './lib/turn.mjs';

function isPrompt(entry, content) {
  // Match the prompt boundary in lib/transcript.mjs.
  return entry.type === 'user' && !entry.isMeta && (typeof content === 'string' ||
    (Array.isArray(content) && !content.some((block) => block?.type === 'tool_result')));
}

function textBlocks(content) {
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text);
}

function collectTurns(source, until) {
  const turns = [];
  let turn;
  const lines = source.trimEnd().split('\n');

  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      if (index === lines.length - 1) break;
      throw new Error(`잘못된 transcript JSONL (${index + 1}번째 줄)`);
    }

    if (!entry || entry.isSidechain) continue;
    const content = entry.message?.content;
    if (isPrompt(entry, content)) {
      turn = undefined;
      const timestamp = Date.parse(entry.timestamp);
      if (until !== undefined && !(timestamp < until)) continue;
      turn = {
        prompt: typeof content === 'string' ? content : textBlocks(content).join('\n\n'),
        timestamp,
        response: [],
      };
      turns.push(turn);
    } else if (turn && entry.type === 'assistant' && Array.isArray(content)) {
      turn.response.push(...textBlocks(content));
    }
  }

  return turns;
}

function formatTurn(turn, date, index) {
  const id = `${date}-B${String(index + 1).padStart(3, '0')}`;
  const time = Number.isFinite(turn.timestamp) ? ` · ${localTime(new Date(turn.timestamp))}` : '';
  const response = fence(redact(turn.response.join('\n\n')), 'markdown');
  return `## ${id}${time}\n\n${promptSection(turn.prompt)}\n### 응답\n${response}\n`;
}

function main(args) {
  const [transcript, date, output, option, cutoff] = args;
  const until = option === '--until' ? Date.parse(cutoff) : undefined;
  if (!transcript || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !output ||
      (args.length !== 3 && (args.length !== 5 || !Number.isFinite(until)))) {
    throw new Error('사용법: node scripts/records/backfill.mjs <transcript.jsonl> <date> <out.md> [--until <ISO 시각>]');
  }

  const header = frontmatter({
    title: `${date} 하네스 이전 대화 원문`,
    date,
    type: 'conversation',
    area: ['records'],
    status: 'accepted',
    related: [],
  });
  const turns = collectTurns(readFileSync(transcript, 'utf8'), until);
  const contents = [header, ...turns.map((turn, index) => formatTurn(turn, date, index))].join('\n');
  mkdirSync(dirname(output), { recursive: true });
  writeAtomically(output, contents);
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
