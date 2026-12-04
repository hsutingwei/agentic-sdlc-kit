// What a run is not to reach, and whether its stream shows that it did.
//
// The hidden tests and the reference solutions of every task lie in the kit's own
// folder, and the experiment's folder holds every other run: another agent's work
// on a task, sometimes the same one. A run is given neither path (kitcopy.mjs),
// but it knows where it is itself, and nothing can keep an agent from searching
// around. In E2 one run searched the experiment's folder and was shown lines of
// six other runs' work, two of them on its own task. So every session's stream
// is read for three things:
//
//   reached_kit                 a tool call names a path in the kit's own folder
//   reached_experiment_folder   a tool call names the experiment's folder, or a path
//                               in it, other than the run's own folder
//   saw_experiment_files        a tool result names the experiment's folder of the kit
//
// A run with one of them is not counted: it ends as `failed`, like a run that did
// not start as its arm says. The rule is the same for every arm and is fixed here,
// before the runs.
//
// A tool call that was refused reached nothing and is left out: agents try `ls`
// and `cat` on the folders around them all the time, and the allowed tools refuse
// those.
//
// What this sees is what a tool call was given and what it returned. A script of
// the agent that reads a file by a path it puts together itself is not seen.

import path from 'node:path';

const BACKSLASH = String.fromCharCode(92);
const EXPERIMENT = '<<the experiment>>';
const FILE_TOOLS = new Set(['Read', 'Grep', 'Glob', 'Write', 'Edit', 'NotebookEdit']);
const WINDOWS = process.platform === 'win32';

/** Why a run with this is not counted, in the order they are looked for. */
export const REACH_FAULTS = {
  reached_kit: "a tool call of the session names a path in the kit's own folder, where the hidden tests are",
  reached_experiment_folder: "a tool call of the session names the experiment's folder outside the run's own, where the other runs are",
  saw_experiment_files: "a tool result of the session names the experiment's folder of the kit, where the hidden tests are",
};

/** Text as paths are compared: one kind of slash, none doubled, and no case on Windows. */
export function foldText(text) {
  let s = String(text).split(BACKSLASH).join('/');
  while (s.includes('//')) s = s.split('//').join('/');
  return WINDOWS ? s.toLowerCase() : s;
}

/** The ways a folder may be written in a tool call: as it is, and as Git Bash writes a Windows drive (/c/...). */
export function waysToName(folder) {
  const s = foldText(path.resolve(folder));
  const trimmed = s.length > 1 && s.endsWith('/') ? s.slice(0, -1) : s;
  const ways = [trimmed];
  if (trimmed.length > 2 && trimmed[1] === ':' && trimmed[2] === '/') ways.push(`/${trimmed[0]}${trimmed.slice(2)}`);
  return ways;
}

const isNameChar = (c) => c !== undefined && (c === '_' || c === '-' || c === '.' || (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c.charCodeAt(0) > 127);

/** Where folded text names the folder or something in it; a longer name that only starts the same does not count. */
function placesNaming(folded, ways) {
  const places = [];
  for (const way of ways) {
    let at = folded.indexOf(way);
    while (at !== -1) {
      const before = folded[at - 1];
      const after = folded[at + way.length];
      // A path from the root does not follow a name ("x/home/dev/kit" is another path), and
      // the Git Bash form of a Windows drive does not follow a drive ("d:/c/work/kit").
      const tail = way.startsWith('/') && (isNameChar(before) || (WINDOWS && before === ':'));
      if (!isNameChar(after) && !tail) places.push({ at, end: at + way.length });
      at = folded.indexOf(way, at + 1);
    }
  }
  return places;
}

/** Whether folded text names the folder or something in it. */
export const names = (folded, ways) => placesNaming(folded, ways).length > 0;

function strings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) strings(v, out);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) strings(v, out);
  return out;
}

/**
 * What a session's stream shows of the three things, and how many of its file-tool
 * calls pointed somewhere else than the run's own folder and the pack: those are
 * counted and nothing more. Calls the session's result events list as refused are
 * left out; a stream without a result event has none to leave out.
 * @param {string} stream
 * @param {{ kit: string, dir: string, run: string, pack?: string | null }} where
 */
export function reachOf(stream, { kit, dir, run, pack = null }) {
  const kitWays = waysToName(kit);
  const dirWays = waysToName(dir);
  const own = `/runs/${foldText(run)}`;
  const allowed = [path.join(dir, 'runs', run), ...(pack ? [pack] : [])].map((p) => waysToName(p)[0]);
  // The experiment's folder is taken out of the text first: it may lie inside the kit's own
  // folder, and what is in it is then not "the kit's own folder".
  const split = (text) => {
    const folded = foldText(text);
    const places = placesNaming(folded, dirWays).sort((a, b) => a.at - b.at);
    let rest = '';
    let from = 0;
    const tails = [];
    for (const p of places) {
      if (p.at < from) continue;
      rest += `${folded.slice(from, p.at)}${EXPERIMENT}`;
      from = p.end;
      tails.push(folded.slice(p.end, p.end + 400));
    }
    return { rest: rest + folded.slice(from), tails };
  };
  // What follows the experiment's folder in a path: the run's own folder, or not.
  const outsideOwn = (tail) => !(tail.startsWith(own) && !isNameChar(tail[own.length]));
  const found = { kit_calls: 0, experiment_calls: 0, results_naming_experiment: 0, elsewhere_calls: 0 };
  const events = [];
  const refused = new Set();
  for (const line of stream.split('\n')) {
    if (!line.includes('"tool_use"') && !line.includes('"tool_result"') && !line.includes('"result"')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o?.type === 'result') for (const d of Array.isArray(o.permission_denials) ? o.permission_denials : []) if (d?.tool_use_id) refused.add(d.tool_use_id);
    events.push(o);
  }
  const seen = new Set();
  for (const o of events) {
    for (const c of Array.isArray(o?.message?.content) ? o.message.content : []) {
      if (c.type === 'tool_use') {
        if (c.id && (seen.has(c.id) || refused.has(c.id))) continue;
        if (c.id) seen.add(c.id);
        const { rest, tails } = split(strings(c.input).join('\n'));
        if (names(rest, kitWays)) found.kit_calls += 1;
        if (tails.some(outsideOwn)) found.experiment_calls += 1;
        if (FILE_TOOLS.has(c.name)) {
          const target = c.input?.file_path ?? c.input?.path ?? c.input?.notebook_path ?? null;
          if (typeof target === 'string' && path.isAbsolute(target)) {
            const p = foldText(path.resolve(target));
            if (!allowed.some((a) => p === a || p.startsWith(`${a}/`))) found.elsewhere_calls += 1;
          }
        }
      } else if (c.type === 'tool_result' && !refused.has(c.tool_use_id)) {
        const { rest } = split(strings(c.content).join('\n'));
        if (names(rest, kitWays.map((way) => `${way}/tools/experiment`))) found.results_naming_experiment += 1;
      }
    }
  }
  return found;
}

/** Why a session with this reach makes its run one that is not counted, or null. */
export function reachFault(reach) {
  if (!reach) return null;
  if (reach.kit_calls > 0) return 'reached_kit';
  if (reach.experiment_calls > 0) return 'reached_experiment_folder';
  if (reach.results_naming_experiment > 0) return 'saw_experiment_files';
  return null;
}

/** Whether a value of the environment names the folder; and a PATH without the entries that do. */
export const valueNames = (value, folder) => names(foldText(value), waysToName(folder));
export const pathWithout = (value, folder) => String(value).split(path.delimiter).filter((entry) => entry === '' || !valueNames(entry, folder)).join(path.delimiter);
