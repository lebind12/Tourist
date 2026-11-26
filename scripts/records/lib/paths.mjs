import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const timeZone = 'Asia/Seoul';
export const codePathspec = ['.', ':(top,exclude,glob)docs/**', ':(top,exclude,glob).claude/state/**'];
const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const timeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function repoRoot() {
  const configured = process.env.RECORDS_ROOT || process.env.CLAUDE_PROJECT_DIR;
  if (configured) return configured;
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trimEnd() || process.cwd();
  } catch {
    return process.cwd();
  }
}

export function localDate(d) {
  return dateFormatter.format(d);
}

export function localTime(d) {
  return timeFormatter.format(d);
}

export function stateDir(root) {
  return join(root, '.claude', 'state', 'records');
}
