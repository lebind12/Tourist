import { stringify } from 'yaml';

export function fence(text, info = '') {
  let length = 3;
  for (const [backticks] of text.matchAll(/`+/g)) {
    length = Math.max(length, backticks.length + 1);
  }

  const marker = '`'.repeat(length);
  const newline = text.endsWith('\n') ? '' : '\n';
  return `${marker}${info}\n${text}${newline}${marker}`;
}

export function frontmatter(fields) {
  return `---\n${stringify(fields)}---\n`;
}
