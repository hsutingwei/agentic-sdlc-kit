// Starting a command that a project's settings name, without a shell deciding
// what its arguments mean.
//
// On POSIX the command is started as it is. On Windows a program can be started
// that way, but npm, pnpm, yarn and many other tools are batch files there, and
// only cmd.exe runs a batch file. For those the command line is built here, and
// only from arguments in which cmd.exe finds nothing to interpret: anything else
// is refused with a sentence, instead of being run as something it was not meant
// to be.

import { statSync } from 'node:fs';
import path from 'node:path';

const BACKSLASH = String.fromCharCode(92);
// Characters cmd.exe gives no meaning to.
const PLAIN = new Set([...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-+=:,./@', BACKSLASH]);
const isPlain = (text) => text !== '' && [...text].every((c) => PLAIN.has(c));

/** A variable of the environment, whatever case its name has there (Windows: Path, PATH). */
function envValue(env, name) {
  for (const [key, value] of Object.entries(env ?? {})) if (key.toUpperCase() === name) return value;
  return undefined;
}

function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Where a command is, as the system would find it: its full path, or null.
 * A name with a folder in it is looked for from `cwd`, any other on the PATH; on
 * Windows a name without an extension is tried with those of PATHEXT.
 */
export function findCommand(cmd, { env = process.env, cwd = process.cwd(), platform = process.platform } = {}) {
  const windows = platform === 'win32';
  const named = cmd.includes('/') || (windows && cmd.includes(BACKSLASH));
  // The PATH is this machine's, whatever system's rules are asked for: it is split as this machine writes it.
  const dirs = named ? [cwd] : (envValue(env, 'PATH') ?? '').split(path.delimiter).filter(Boolean);
  const extensions = windows && path.extname(cmd) === '' ? (envValue(env, 'PATHEXT') ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  for (const dir of dirs) {
    for (const extension of extensions) {
      const full = path.resolve(dir, cmd + extension);
      if (isFile(full)) return full;
    }
  }
  return null;
}

/**
 * How to start `cmd` with `args`.
 * @returns {{ command: string, args: string[], options: object } | { error: string }}
 *   `options` are for spawn, on top of the caller's own.
 */
export function startable(cmd, args, { env = process.env, cwd = process.cwd(), platform = process.platform } = {}) {
  if (cmd === 'node') return { command: process.execPath, args, options: {} };
  if (platform !== 'win32') return { command: cmd, args, options: {} };
  const full = findCommand(cmd, { env, cwd, platform });
  // Not found: started as named, so that the caller gets the system's own error.
  if (!full) return { command: cmd, args, options: {} };
  const lower = full.toLowerCase();
  if (!lower.endsWith('.cmd') && !lower.endsWith('.bat')) return { command: full, args, options: {} };

  const odd = args.find((arg) => !isPlain(arg));
  if (odd !== undefined) {
    return { error: `${cmd} is a batch file on Windows, and cmd.exe would read "${odd}" as more than an argument. Put the command into a script of the project and name the script here.` };
  }
  if (full.includes('"') || full.includes('%')) return { error: `${cmd} is a batch file in a folder whose name cmd.exe would not take as it is: ${full}` };
  return {
    command: envValue(env, 'COMSPEC') ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `""${full}" ${args.join(' ')}"`],
    options: { windowsVerbatimArguments: true },
  };
}
