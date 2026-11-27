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
  String.raw`(?<quote>"|\x60+|(?<!\w)')`,
].join('|');

const assignmentAt = new RegExp(assignment, 'y');
const inlineBearer = new RegExp(String.raw`${bearer}[ \t]+`, 'y');
const logKey = /[A-Za-z_][\w.-]*[ \t]*[:=]/.source;
const fieldBoundary = new RegExp(String.raw`[,;][ \t]*(?:${assignment}|${logKey}|${bearer}\s+|${knownKey})`, 'y');
const quote = /["'\x60]/;
const emptyValue = /[,;)\]}>]+(?=[\s\x60]|$)/y;
const emptyTemplateTail = /[ \t]*(?:[;,\])}]|\/\/|\/\*|[\r\n]|$)/y;
const javascriptFence = /^[ \t]*(?:js|javascript|mjs|cjs)(?=[ \t]|$)/i;

function matchesAt(pattern, text, start) {
  pattern.lastIndex = start;
  return pattern.test(text);
}

function backtickEnd(text, start) {
  let end = start;
  while (text[end] === '\x60') end++;
  return end;
}

function closingQuote(text, start, delimiter) {
  for (let end = start + delimiter.length; end < text.length; end++) {
    if (text[end] === delimiter[0]) {
      if (delimiter[0] !== '\x60') return end;
      const runEnd = backtickEnd(text, end);
      if (runEnd - end === delimiter.length) return end;
      end = runEnd - 1;
    }
    if (text[end] === '\\') end++;
  }
  return text.length;
}

function fencedCodeAt(text, start, delimiter) {
  if (delimiter.length < 3) return;
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  if (!/^ {0,3}$/.test(text.slice(lineStart, start))) return;
  const openLineEnd = text.indexOf('\n', start);
  const infoStart = start + delimiter.length;
  if (openLineEnd === -1 || text.slice(infoStart, openLineEnd).includes('\x60')) return;

  const infoEnd = openLineEnd - (text[openLineEnd - 1] === '\r' ? 1 : 0);
  const info = text.slice(infoStart, infoEnd);
  const bodyStart = openLineEnd + 1;
  const closingFence = /^ {0,3}(\x60{3,})[ \t]*(?=\r?$)/gm;
  closingFence.lastIndex = bodyStart;
  let close;
  while ((close = closingFence.exec(text)) && close[1].length < delimiter.length) {
    // A shorter fence can occur inside the block.
  }
  const end = close ? closingFence.lastIndex : text.length;
  let bodyEnd = close?.index ?? end;
  if (close && bodyEnd > bodyStart) {
    bodyEnd--;
    if (text[bodyEnd - 1] === '\r') bodyEnd--;
  }
  return {
    end,
    replacement: delimiter + redact(info) + text.slice(infoEnd, bodyStart) +
      redactText(text.slice(bodyStart, bodyEnd), javascriptFence.test(info)) + text.slice(bodyEnd, end),
  };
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

function valueAt(text, start, isBearer, javascript = false) {
  if (start === text.length) return;
  if (quote.test(text[start])) {
    const delimiter = text[start] === '\x60' ? text.slice(start, backtickEnd(text, start)) : text[start];
    const emptyTemplate = !isBearer && delimiter === '``' && matchesAt(emptyTemplateTail, text, start + 2);
    if (emptyTemplate && javascript) return emptyTemplateValue(start);
    const close = closingQuote(text, start, delimiter);
    // Outside a labeled JavaScript block, a matching span can contain a secret.
    if (emptyTemplate && close === text.length) return emptyTemplateValue(start);
    return close === text.length
      ? { end: close, replacement: delimiter + masked }
      : { end: close + delimiter.length, replacement: delimiter + masked + delimiter };
  }
  if (isBearer ? matchesAt(assignmentAt, text, start) : matchesAt(emptyValue, text, start)) return;
  const end = bareEnd(text, start, isBearer);
  if (end > start) return { end, replacement: masked };
}

function emptyTemplateValue(start) {
  return { end: start + 2, replacement: '`' + masked + '`' };
}

function redactQuoted(text, start, close, delimiter) {
  const original = text.slice(start, close + delimiter.length);
  const contents = text.slice(start + delimiter.length, close);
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
  return delimiter + redact(contents) + delimiter;
}

function redactText(text, javascript = false) {
  const candidates = new RegExp(starts, 'g');
  const output = [];
  let offset = 0;
  for (let match; (match = candidates.exec(text));) {
    const { assignment, bearer, known, quote } = match.groups;
    const start = candidates.lastIndex;
    let value;
    if (quote) {
      value = fencedCodeAt(text, match.index, quote);
      if (!value) {
        // A delimiter bounds every rule inside its field.
        const close = closingQuote(text, match.index, quote);
        if (close < text.length) {
          value = { end: close + quote.length, replacement: redactQuoted(text, match.index, close, quote) };
        }
      }
    } else if (known) {
      value = { end: start, replacement: masked };
    } else {
      if (assignment && matchesAt(inlineBearer, text, start)) {
        value = valueAt(text, inlineBearer.lastIndex, true);
      }
      value ??= valueAt(text, start, Boolean(bearer), javascript);
    }
    if (!value) continue;

    output.push(text.slice(offset, match.index), assignment ?? bearer ?? '', value.replacement);
    offset = candidates.lastIndex = value.end;
  }
  output.push(text.slice(offset));
  return output.join('');
}

export function redact(text) {
  return redactText(text);
}
