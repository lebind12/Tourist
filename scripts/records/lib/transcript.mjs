import { readFileSync } from 'node:fs';

export function lastTurnResponse(transcriptPath) {
  let source;
  try {
    source = readFileSync(transcriptPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }

  const lines = source.trimEnd().split('\n');
  let response = null;

  for (const [index, line] of lines.entries()) {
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
      response = [];
    } else if (response && entry?.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === 'text' && typeof block.text === 'string') response.push(block.text);
      }
    }
  }

  return response?.join('\n\n') ?? '';
}

function isPromptContent(content) {
  return typeof content === 'string' ||
    (Array.isArray(content) && !content.some((block) => block?.type === 'tool_result'));
}
