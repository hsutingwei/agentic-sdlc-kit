// .asdk/implement.json: how the kit starts an implementer (asdk flow next --implement).
// Read from the main checkout on the integration branch, like the gates: a task
// branch cannot change how its own implementer is started.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { usageError } from '../../core/errors.mjs';
import { IMPLEMENT_TOOLS } from '../../adapters/claude-code/implementer.mjs';

export const IMPLEMENT_FILE = path.join('.asdk', 'implement.json');
// max_runs_per_task: the first run, the one change the flow sends back by itself, and one more
// (a report to mend, or a change a person refused). The number has no measurement behind it.
export const IMPLEMENT_DEFAULTS = Object.freeze({ agent: 'implementer', max_runs_per_task: 3, timeout_minutes: 20, allowed_tools: Object.freeze([...IMPLEMENT_TOOLS]) });

const KNOWN = new Set(['schema_version', ...Object.keys(IMPLEMENT_DEFAULTS)]);

export function loadImplementConfig(top) {
  const file = path.join(top, IMPLEMENT_FILE);
  if (!existsSync(file)) return { ...IMPLEMENT_DEFAULTS, allowed_tools: [...IMPLEMENT_DEFAULTS.allowed_tools] };
  let raw;
  try {
    const text = readFileSync(file, 'utf8');
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (err) {
    throw usageError(`${IMPLEMENT_FILE} is not valid JSON: ${err.message}`);
  }
  const fail = (msg) => {
    throw usageError(`${IMPLEMENT_FILE}: ${msg}`);
  };
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) fail('must be an object');
  if (raw.schema_version !== 1) fail('schema_version must be 1');
  for (const key of Object.keys(raw)) if (!KNOWN.has(key)) fail(`unknown setting "${key}"`);
  const c = { ...IMPLEMENT_DEFAULTS, ...raw };
  delete c.schema_version;
  if (typeof c.agent !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(c.agent)) fail('agent must be the name of an agent definition: lower-case letters, digits and hyphens');
  if (!Number.isInteger(c.max_runs_per_task) || c.max_runs_per_task < 1 || c.max_runs_per_task > 20) fail('max_runs_per_task must be a whole number from 1 to 20');
  if (!Number.isInteger(c.timeout_minutes) || c.timeout_minutes < 1 || c.timeout_minutes > 120) fail('timeout_minutes must be a whole number from 1 to 120');
  if (!Array.isArray(c.allowed_tools) || c.allowed_tools.length === 0 || c.allowed_tools.some((t) => typeof t !== 'string' || t.trim() === '' || t.includes(','))) {
    fail('allowed_tools must be a list of tool rules such as "Read" or "Bash(npm test:*)", with no comma in a rule');
  }
  c.allowed_tools = [...c.allowed_tools];
  return c;
}
