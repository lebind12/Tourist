import { readFileSync } from 'node:fs';

export function lastTurnResponse(transcriptPath) {
  return turnResponse(transcriptPath).text;
}

function readTranscript(path) {
  try {
    return readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

export function transcriptLineCount(path) {
  if (typeof path !== 'string' || !path) return undefined;
  const source = readTranscript(path);
  return source.split('\n').length - Number(!source || source.endsWith('\n'));
}

export function turnResponse(transcriptPath, startLine) {
  const lines = readTranscript(transcriptPath).trimEnd().split('\n');
  let response = startLine === undefined ? null : [];
  let lastLine = null;

  for (let index = startLine ?? 0; index < lines.length; index += 1) {
    const line = lines[index];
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
    if (startLine === undefined && entry?.type === 'user' && !entry.isMeta && isPromptContent(content)) {
      response = [];
      lastLine = null;
    } else if (response && entry?.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type === 'text' && typeof block.text === 'string') {
          response.push(block.text);
          lastLine = index;
        }
      }
    }
  }

  return { text: response?.join('\n\n') ?? '', lastLine };
}

function isPromptContent(content) {
  return typeof content === 'string' ||
    (Array.isArray(content) && !content.some((block) => block?.type === 'tool_result'));
}
