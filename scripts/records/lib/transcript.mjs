import { readFileSync } from 'node:fs';

export function lastTurnResponse(transcriptPath) {
  return turnResponse(transcriptPath, { includeRepeatedPromptIds: true }).text;
}

export function turnResponse(transcriptPath, { promptCount = 1, afterLine, includeRepeatedPromptIds = false } = {}) {
  let source;
  try {
    source = readFileSync(transcriptPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { text: '', lastLine: null };
    throw error;
  }

  const lines = source.trimEnd().split('\n');
  const prompts = [];
  const promptIds = new Set();
  const responses = [];

  for (const [index, line] of lines.entries()) {
    if (afterLine !== undefined && index <= afterLine) continue;
    if (!line.trim()) continue;

    let entry;
    try {
      entry = JSON.parse(line);
    } catch (error) {
      if (index === lines.length - 1) break;
      throw error;
    }

    if (entry?.isSidechain) continue;

    const content = entry?.message?.content;
    if (entry?.type === 'user' && !entry.isMeta && isPromptContent(content)) {
      // Claude can record an interruption under the preceding prompt's ID.
      if (!includeRepeatedPromptIds && entry.promptId) {
        if (promptIds.has(entry.promptId)) continue;
        promptIds.add(entry.promptId);
      }
      prompts.push(index);
    } else if (entry?.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === 'text' && typeof block.text === 'string') {
          responses.push({ index, text: block.text });
        }
      }
    }
  }

  const start = afterLine ?? prompts.at(-promptCount) ?? Infinity;
  const blocks = responses.filter(({ index }) => index > start);
  return { text: blocks.map(({ text }) => text).join('\n\n'), lastLine: blocks.at(-1)?.index ?? null };
}

function isPromptContent(content) {
  return typeof content === 'string' ||
    (Array.isArray(content) && !content.some((block) => block?.type === 'tool_result'));
}
