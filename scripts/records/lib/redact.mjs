const knownKey = /sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}/g;
const bearerToken = /(\bBearer\s+)\S+/gi;
const keywordValue = /(\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*)\S+/gi;
const constantValue = /(\b(?:[A-Z_]*SECRET[A-Z_]*|[A-Z_]*KEY)\s*[:=]\s*)\S+/g;

export function redact(text) {
  return text
    .replace(bearerToken, '$1[REDACTED]')
    .replace(keywordValue, '$1[REDACTED]')
    .replace(constantValue, '$1[REDACTED]')
    .replace(knownKey, '[REDACTED]');
}
