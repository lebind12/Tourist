const knownKey = /sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}/g;
const bearerToken = /(\bBearer\s+)\S+/gi;
const keywords = /password|passwd|secret|token|api[_-]?key/.source
  .replace(/[a-z]/g, (letter) => '[' + letter + letter.toUpperCase() + ']');
const constants = /[A-Z_]*SECRET[A-Z_]*|[A-Z_]*KEY/.source;
const assignmentValue = assignment('\\b(?:' + keywords + '|' + constants + ')');

function assignment(key) {
  const prefix = key + /[ \t]*[:=][ \t]*/.source;
  const emptyCodeSpan = '(?!(?<=\\x60)' + prefix + '\\x60)';
  const quoted = /(?<quote>["'\x60])(?:\\[\s\S]|(?!\k<quote>)[^\\])*(?:(\k<quote>)|\\?$)/;
  const emptyValue = /(?![,;)\]}>]+(?=[\s\x60]|$))/.source;
  const nextAssignment = /(?!;[ \t]*[A-Za-z_]\w*=)/.source;
  const bare = emptyValue + nextAssignment + /[^\s"'\x60]/.source +
    '(?:' + nextAssignment + /[^\s\x60]/.source + ')*';
  return new RegExp(emptyCodeSpan + '(' + prefix + ')(?:' + quoted.source + '|' + bare + ')', 'g');
}

function redactAssignment(_match, prefix, opening = '', closing = '') {
  return prefix + opening + '[REDACTED]' + closing;
}

export function redact(text) {
  return text
    .replace(bearerToken, '$1[REDACTED]')
    .replace(assignmentValue, redactAssignment)
    .replace(knownKey, '[REDACTED]');
}
