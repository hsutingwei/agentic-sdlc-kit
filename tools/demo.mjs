#!/usr/bin/env node
// A demo that needs nothing but Node.js and git: one task of the demo project, three
// changes of a scripted agent that the kit stops, and the one it merges.
//
// Usage: node tools/demo.mjs [--short] [--keep] [--no-color]      (or: npm run demo)
//
// It works in a new folder under the machine's temp folder and removes it at the
// end; --keep leaves it there and says where. --short shows of every command only
// the lines the story turns on. Nothing of your own is read or changed.

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from '../core/cli.mjs';
import { AsdkError } from '../core/errors.mjs';
import { tellStory } from './lib/demo-story.mjs';

const USAGE = 'node tools/demo.mjs [--short] [--keep] [--no-color]';

let root = null;
let keep = false;
try {
  const { values } = parse(process.argv.slice(2), { short: { type: 'boolean' }, keep: { type: 'boolean' }, 'no-color': { type: 'boolean' } }, { usage: USAGE });
  keep = values.keep === true;
  const color = process.stdout.isTTY === true && !values['no-color'] && !process.env.NO_COLOR;
  root = mkdtempSync(path.join(realpathSync.native(os.tmpdir()), 'asdk-demo-'));
  tellStory({ root, color, short: values.short === true });
  if (keep) console.log(`\nkept: ${root}`);
} catch (err) {
  console.error(`demo: ${err.message}`);
  process.exitCode = err instanceof AsdkError ? err.exitCode : 1;
} finally {
  if (root && !keep) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
