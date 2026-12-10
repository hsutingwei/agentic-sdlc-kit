// The brief of a task: briefs/<TASK-ID>.json as it is in one commit, or the brief
// that was recorded for the task in the kit's own data.
//
// The reviewer reads the brief of the commit it reviews; the merge gate reads the
// brief of the integration branch, so a task branch cannot widen its own scope.
//
// A brief on the integration branch has to be merged there before the task starts.
// Where that is too much, `asdk flow brief` records one for the task instead: its
// text is kept outside the repository, where no branch reaches it, and the event
// keeps its hash. The integration branch's brief comes first when there is one.
// A recorded brief can be recorded again; every record is in the events.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ruleError } from '../../core/errors.mjs';
import { tryGit } from '../../core/git.mjs';
import { validateContract } from '../../core/validate.mjs';
import { withCollectorLock } from '../../collector/lib/locks.mjs';
import { dataPath } from '../../collector/lib/paths.mjs';
import { appendEvent, makeEvent } from '../../collector/lib/store.mjs';
import { openTask } from '../../collector/lib/tasks.mjs';

const BOM = String.fromCharCode(0xfeff);
const sha256 = (text) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

export const briefPath = (taskId) => `briefs/${taskId}.json`;

/** A brief's text as a valid task brief of `taskId`; `where` names it in an error. */
function parseBrief(text, taskId, where) {
  let brief;
  try {
    brief = JSON.parse(text.startsWith(BOM) ? text.slice(1) : text);
  } catch (err) {
    throw ruleError(`${where} is not valid JSON: ${err.message}`);
  }
  const check = validateContract('task-brief', brief);
  if (!check.valid) throw ruleError(`${where} is not a valid task brief: ${check.errors[0].path} ${check.errors[0].message}`);
  if (brief.task_id !== taskId) throw ruleError(`${where} is the brief of ${brief.task_id}, not ${taskId}`);
  return brief;
}

/**
 * The brief of `taskId` in `ref`, or null when that commit has none. A brief that is
 * there must be valid JSON, a valid task brief, and the brief of that task.
 * @returns {{ text: string, brief: object } | null}
 */
export function readBrief(env, { repo, ref, taskId }) {
  const rel = briefPath(taskId);
  const shown = tryGit(['show', `${ref}:${rel}`], { cwd: repo, env });
  if (!shown.ok) return null;
  return { text: shown.stdout, brief: parseBrief(shown.stdout, taskId, rel) };
}

const recordFile = (env, projectId, taskId, hash) => dataPath(env, 'briefs', projectId, taskId, `${hash}.json`);

/**
 * Records `text` as the brief of an open task. The text is kept as it is, in the
 * kit's data; the event keeps its hash, so a file changed afterwards is not taken.
 * @returns {{ sha256: string, file: string, brief: object, records: number }}
 */
export function recordBrief(env, { taskId, text, now }) {
  const brief = parseBrief(text, taskId, 'the brief');
  return withCollectorLock(env, 'tasks', () => {
    const task = openTask(env, taskId);
    if (brief.project_id !== task.project_id) throw ruleError(`the brief is of project ${brief.project_id}, and task ${taskId} is of ${task.project_id}`);
    const hash = sha256(text);
    const file = recordFile(env, task.project_id, taskId, hash);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    appendEvent(
      env,
      makeEvent({ source: 'cli', event: 'brief.record', project_id: task.project_id, task_id: taskId, data: { sha256: hash, criteria: brief.acceptance_criteria.length, allowed_paths: brief.scope.allowed_paths.length } }, now),
    );
    return { sha256: hash, file, brief, records: task.briefs.length + 1 };
  });
}

/**
 * The brief recorded last for a task, or null when none was. One whose file is gone,
 * or is no longer what was recorded, is refused: it is what a change is judged by.
 * @param {{ task_id: string, project_id: string, briefs?: Array<{ ts: string, sha256: string }> }} task
 * @returns {{ text: string, brief: object, from: 'record', sha256: string, recorded_at: string, records: number } | null}
 */
export function recordedBrief(env, task) {
  const last = task.briefs?.at(-1);
  if (!last) return null;
  const file = recordFile(env, task.project_id, task.task_id, last.sha256);
  if (!existsSync(file)) throw ruleError(`the brief recorded for ${task.task_id} is no longer in the kit's data (${String(last.sha256).slice(0, 12)})`);
  const text = readFileSync(file, 'utf8');
  if (sha256(text) !== last.sha256) throw ruleError(`the brief recorded for ${task.task_id} was changed after it was recorded`);
  return { text, brief: parseBrief(text, task.task_id, 'the recorded brief'), from: 'record', sha256: last.sha256, recorded_at: last.ts, records: task.briefs.length };
}

/**
 * The brief a task is judged by: the one `ref` has, and when it has none, the one
 * recorded for the task. null when there is neither.
 * @returns {{ text: string, brief: object, from: 'branch' | 'record' } | null}
 */
export function taskBrief(env, { repo, ref, task }) {
  const onBranch = readBrief(env, { repo, ref, taskId: task.task_id });
  return onBranch ? { ...onBranch, from: 'branch' } : recordedBrief(env, task);
}
