const knownKey = /sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}/;
const shellAssignment = /[A-Za-z_]\w*=/;
const masked = '[REDACTED]';

function caseInsensitive(pattern) {
  return pattern.source.replace(/[a-z]/g, (letter) => '[' + letter + letter.toUpperCase() + ']');
}

function quotedValue(quote, end) {
  const delimiter = String.raw`\k<${quote}>`;
  return String.raw`(?<${quote}>["'\x60])(?:\\[\s\S]|(?!${delimiter})[^\\])*(?:(?<${end}>${delimiter})|\\?$)`;
}

function redactionPattern() {
  const keywords = caseInsensitive(/password|passwd|secret|token|api[_-]?key/);
  const constants = /[A-Z_]*SECRET[A-Z_]*|[A-Z_]*KEY/.source;
  const namespace = /(?:[\w.-]*[.-])?/.source;
  const prefix = `${namespace}(?:${keywords}|${constants})` + /[ \t]*[:=][ \t]*/.source;
  const emptyCodeSpan = String.raw`(?!(?<=\x60)${prefix}\x60)`;
  const emptyValue = /(?![,;)\]}>]+(?=[\s\x60]|$))/.source;
  const nextAssignment = String.raw`(?!;[ \t]*(?:${prefix}|${shellAssignment.source}))`;
  const bare = String.raw`${nextAssignment}[^\s"'\x60](?:${nextAssignment}[^\s\x60])*`;
  const bearer = caseInsensitive(/bearer/);
  const inlineBearer = bearer + /[ \t]+/.source;
  const bearerValue = String.raw`(?!${prefix})(?:${nextAssignment}[^\s"'\x60])+`;
  const assigned = [
    `(?:${inlineBearer})?` + quotedValue('assignedQuote', 'assignedEnd'),
    inlineBearer + bearerValue,
    emptyValue + bare,
  ].join('|');
  const authorization = [quotedValue('authQuote', 'authEnd'), bearerValue].join('|');

  // Match ranges on the original input so one rule cannot consume another rule's delimiters.
  return new RegExp([
    String.raw`(?<![\w.-])${emptyCodeSpan}(?<assignment>${prefix})(?:${assigned})`,
    String.raw`(?<bearer>\b${bearer}\s+)(?:${authorization})`,
    knownKey.source,
  ].join('|'), 'g');
}

const sensitiveValue = redactionPattern();

export function redact(text) {
  return text.replace(sensitiveValue, (_match, ...captures) => {
    const {
      assignment = '', assignedQuote = '', assignedEnd = '',
      bearer = '', authQuote = '', authEnd = '',
    } = captures.at(-1);
    return assignment + bearer + assignedQuote + authQuote + masked + assignedEnd + authEnd;
  });
}
