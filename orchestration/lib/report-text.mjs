// Finding the agent report in what an agent replied.
//
// An agent hands its work back as text: a sentence or two, perhaps a fenced
// block, and the report as a JSON object somewhere in it. The text is searched
// for JSON objects, and the last one that reads like a report is taken, since a
// reply may show the format before it gives the real thing. Whether that object
// is a valid report is for the contract to say (report-check.mjs).

const QUOTE = '"';
const BACKSLASH = String.fromCharCode(92);
const MAX_CHARS = 2 * 1024 * 1024;
// Text full of braces that never close would be read again from each of them.
const MAX_SCANNED = 64 * 1024 * 1024;

/** The end of the balanced braces that open at `start`, or -1 when they never close within `limit` characters. */
function closingBrace(text, start, limit) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  const stop = Math.min(text.length, start + limit);
  for (let i = start; i < stop; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === BACKSLASH) escaped = true;
      else if (ch === QUOTE) inString = false;
    } else if (ch === QUOTE) inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** An object that names a task and says something a report says. */
export const readsLikeReport = (o) => isObject(o) && typeof o.task_id === 'string' && ('brief_sha256' in o || 'acceptance' in o || 'status' in o);

/**
 * The agent report in `text`.
 * @returns {{ report: object | null, candidates: number }} the last object that reads like a
 *   report, and how many such objects the text holds
 */
export function findReport(text) {
  const s = String(text ?? '').slice(-MAX_CHARS);
  let report = null;
  let candidates = 0;
  let left = MAX_SCANNED;
  let i = s.indexOf('{');
  while (i !== -1 && left > 0) {
    const end = closingBrace(s, i, left);
    left -= (end === -1 ? s.length : end) - i + 1;
    let value;
    if (end !== -1) {
      try {
        value = JSON.parse(s.slice(i, end + 1));
      } catch {
        value = undefined;
      }
    }
    if (readsLikeReport(value)) {
      report = value;
      candidates++;
      i = s.indexOf('{', end + 1);
    } else {
      // Not a report itself; one may still lie inside it.
      i = s.indexOf('{', i + 1);
    }
  }
  return { report, candidates };
}
