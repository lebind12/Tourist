const masked = '[REDACTED]';
const knownKey = /sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}/.source;
const keywords = /password|passwd|secret|token|api[_-]?key/.source
  .replace(/[a-z]/g, (letter) => '[' + letter + letter.toUpperCase() + ']');
const constants = /[A-Z_]*SECRET[A-Z_]*|[A-Z_]*KEY/.source;
const assignment = String.raw`(?:[\w.-]*[.-])?(?:${keywords}|${constants})[ \t]*[:=][ \t]*`;
const bearer = /[Bb][Ee][Aa][Rr][Ee][Rr]/.source;
const starts = [
  String.raw`(?<assignment>(?<![\w.-])${assignment})`,
  String.raw`(?<bearer>\b${bearer}\s+)`,
  `(?<known>${knownKey})`,
  String.raw`(?<quote>["\x60]|(?<!\w)')`,
].join('|');

const assignmentAt = new RegExp(assignment, 'y');
const inlineBearer = new RegExp(String.raw`${bearer}[ \t]+`, 'y');
const logKey = /[A-Za-z_][\w.-]*[ \t]*[:=]/.source;
const fieldBoundary = new RegExp(String.raw`[,;][ \t]*(?:${assignment}|${logKey}|${bearer}\s+|${knownKey})`, 'y');
const quote = /["'\x60]/;
const emptyValue = /[,;)\]}>]+(?=[\s\x60]|$)/y;

function matchesAt(pattern, text, start) {
  pattern.lastIndex = start;
  return pattern.test(text);
}

function closingQuote(text, start) {
  const delimiter = text[start];
  for (let end = start + 1; end < text.length; end++) {
    if (text[end] === delimiter) return end;
    if (text[end] === '\\') end++;
  }
  return text.length;
}

function bareEnd(text, start, isBearer) {
  let end = start;
  for (; end < text.length; end++) {
    const char = text[end];
    if (/\s|\x60/.test(char) || (isBearer && quote.test(char))) break;
    if ((char === ',' || char === ';') && matchesAt(fieldBoundary, text, end)) break;
  }
  return end;
}

function valueAt(text, start, isBearer = false) {
  if (start === text.length) return;
  if (quote.test(text[start])) {
    const close = closingQuote(text, start);
    const delimiter = text[start];
    return close === text.length
      ? { end: close, replacement: delimiter + masked }
      : { end: close + 1, replacement: delimiter + masked + delimiter };
  }
  if (isBearer ? matchesAt(assignmentAt, text, start) : matchesAt(emptyValue, text, start)) return;
  const end = bareEnd(text, start, isBearer);
  if (end > start) return { end, replacement: masked };
}

function redactQuoted(text, start, close) {
  const original = text.slice(start, close + 1);
  const contents = original.slice(1, -1);
  // Decode escaped text inside a double-quoted field without changing its surroundings.
  if (original[0] === '"' && contents.includes('\\')) {
    let decoded;
    try {
      decoded = JSON.parse(original);
    } catch {
      // Non-JSON quoted text still has a boundary.
    }
    if (decoded !== undefined) {
      const redacted = redact(decoded);
      return redacted === decoded ? original : JSON.stringify(redacted);
    }
  }
  return original[0] + redact(contents) + original[0];
}

export function redact(text) {
  const candidates = new RegExp(starts, 'g');
  const output = [];
  let offset = 0;
  for (let match; (match = candidates.exec(text));) {
    const { assignment, bearer, known, quote } = match.groups;
    const start = candidates.lastIndex;
    let value;
    if (quote) {
      // A field's content can contain credentials, but its closing quote bounds every rule.
      const close = closingQuote(text, match.index);
      if (close < text.length) {
        value = { end: close + 1, replacement: redactQuoted(text, match.index, close) };
      }
    } else if (known) {
      value = { end: start, replacement: masked };
    } else {
      if (assignment && matchesAt(inlineBearer, text, start)) {
        value = valueAt(text, inlineBearer.lastIndex, true);
      }
      value ??= valueAt(text, start, Boolean(bearer));
    }
    if (!value) continue;

    output.push(text.slice(offset, match.index), assignment ?? bearer ?? '', value.replacement);
    offset = candidates.lastIndex = value.end;
  }
  output.push(text.slice(offset));
  return output.join('');
}
