import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function* linesOutsideFences(lines) {
  let opening = '';
  for (const [index, line] of lines.entries()) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)\r?$/.exec(line);
    if (opening) {
      if (match && match[1][0] === opening[0] && match[1].length >= opening.length && !match[2].trim()) {
        opening = '';
      }
    } else if (match && (match[1][0] === '~' || !match[2].includes('`'))) {
      opening = match[1];
    } else {
      yield [index, line];
    }
  }
}

export function hasDevlogEntry(root, date, turnId) {
  let source;
  try {
    source = readFileSync(join(root, 'docs', 'devlog', `${date}.md`), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }

  const heading = `## ${turnId}`;
  for (const [, line] of linesOutsideFences(source.split('\n'))) {
    if (line.startsWith(heading) && /^(?:\s|$)/.test(line.slice(heading.length))) return true;
  }
  return false;
}
