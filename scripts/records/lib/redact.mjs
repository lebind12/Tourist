const knownKey = /sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}/g;
const bearerToken = /(\bBearer\s+)\S+/gi;
const keywordValue = assignment(/\b(?:password|passwd|secret|token|api[_-]?key)/, 'gi');
const constantValue = assignment(/\b(?:[A-Z_]*SECRET[A-Z_]*|[A-Z_]*KEY)/, 'g');

function assignment(key, flags) {
  const prefix = key.source + /[ \t]*[:=][ \t]*/.source;
  const emptyCodeSpan = '(?!(?<=\\x60)' + prefix + '\\x60)';
  const quoted = /(?<quote>["'\x60])(?:\\[^\r\n]|(?!\k<quote>)[^\\\r\n])*(?:(\k<quote>)|\\?(?=[\r\n]|$))/;
  const bare = /[^\s"'\x60,;)\]}>][^\s\x60]*/;
  return new RegExp(emptyCodeSpan + '(' + prefix + ')(?:' + quoted.source + '|' + bare.source + ')', flags);
}

function redactAssignment(_match, prefix, opening = '', closing = '') {
  return prefix + opening + '[REDACTED]' + closing;
}

export function redact(text) {
  return text
    .replace(bearerToken, '$1[REDACTED]')
    .replace(keywordValue, redactAssignment)
    .replace(constantValue, redactAssignment)
    .replace(knownKey, '[REDACTED]');
}
