import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fence, frontmatter } from './markdown.mjs';
import { redact } from './redact.mjs';

function captureLink(path, file) {
  return `../${path}/${encodeURIComponent(file).replaceAll('(', '%28').replaceAll(')', '%29')}`;
}

function targetOutput(root, path, target, label) {
  if (target.type === 'page') return `![${label}](${captureLink(path, target.file)})`;
  return fence(readFileSync(join(root, 'docs', path, target.file), 'utf8'), 'text');
}

function escapeTargetName(name) {
  return redact(name)
    .replace(/[\\[\]*`|<>~]/g, '\\$&')
    .replace(/^[ \t]*#+/gm, (opening) => opening.replaceAll('#', '\\#'))
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .replace(/[ \t]+#+[ \t]*$/, (closing) => closing.replaceAll('#', '\\#'))
    .replace(/_+/g, (run, index, text) => {
      const before = text.slice(0, index);
      const after = text.slice(index + run.length);
      const opens = /^\S/u.test(after) && (!before || /[\s\p{P}\p{S}]$/u.test(before));
      const closes = /\S$/u.test(before) && (!after || /^[\s\p{P}\p{S}]/u.test(after));
      return opens || closes ? run.replaceAll('_', '\\_') : run;
    });
}

export function formatChangedFiles(files, inferredFiles = []) {
  const inferred = new Set(inferredFiles);
  return files.map((path) => inferred.has(path) ? `${path} (추론)` : path);
}

export function writeChangeDoc(root, { date, turnId, prompt, changedFiles, inferredFiles, before, after }) {
  const afterByName = new Map(after.targets.filter(({ status }) => status === 'ok')
    .map((target) => [target.name, target]));
  const comparable = before.targets.filter(({ name, status }) => status === 'ok' && afterByName.has(name));
  if (!comparable.length) return null;

  const devlog = `devlog/${date}.md`;
  const captureDir = `assets/captures/${date}/${turnId.slice(date.length + 1)}`;
  const sections = comparable.map((first) => {
    const last = afterByName.get(first.name);
    const name = escapeTargetName(first.name);
    const condition = isDeepStrictEqual(first.definition, last.definition) ? '' : '\n\n조건 다름';
    const previous = targetOutput(root, `${captureDir}/before`, first, '전');
    const current = targetOutput(root, `${captureDir}/after`, last, '후');
    const comparison = first.type === 'page' && last.type === 'page'
      ? `| 전 | 후 |\n| --- | --- |\n| ${previous} | ${current} |`
      : `### 전\n\n${previous}\n\n### 후\n\n${current}`;
    return `## ${name}${condition}\n\n${comparison}`;
  });

  const header = frontmatter({
    title: `${turnId} 전후 비교`,
    date,
    type: 'change',
    area: ['records'],
    status: 'accepted',
    related: [`docs/conversations/${date}.md`, `docs/${devlog}`],
  });
  const request = fence(Array.from(redact(prompt)).slice(0, 300).join(''), 'text');
  const files = fence(formatChangedFiles(changedFiles, inferredFiles).join('\n'), 'text');
  const reason = `[개발 일지](../${devlog}#${turnId.toLowerCase()})`;
  const doc = [header.trimEnd(), `## 요청\n\n${request}`, `## 바뀐 파일\n\n${files}`,
    ...sections, `## 이유\n\n${reason}`].join('\n\n');
  const path = join(root, 'docs', 'changes', `${turnId}.md`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${doc}\n`);
  return path;
}
