#!/usr/bin/env node
// Writes examples/review-page: the page a person gets when the kit asks for a
// review, in English and in Traditional Chinese, for two tasks of a fictional
// project.
//
//   DEMO-001  the task of `npm run demo`, at the moment everything a machine can
//             check has passed and a review is still missing
//   DEMO-002  a task whose change a reviewer did not accept (tools/lib/review-example.mjs)
//
// The agents are scripts. Each page is what the kit writes for the commit.
//
// Usage: node tools/make-review-example.mjs [output directory]

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPage } from '../governance/review/page-html.mjs';
import { tellStory } from './lib/demo-story.mjs';
import { EXAMPLE_TASK, reviewedExample } from './lib/review-example.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LANGUAGES = ['en', 'zh-TW'];
const EXAMPLES = [
  ['DEMO-001', (root) => tellStory({ root, out: () => {} }).page],
  [EXAMPLE_TASK, (root) => reviewedExample({ root }).page],
];

const out = path.resolve(process.argv[2] ?? path.join(KIT, 'examples', 'review-page'));
mkdirSync(out, { recursive: true });
for (const [task, pageOf] of EXAMPLES) {
  const root = mkdtempSync(path.join(realpathSync.native(os.tmpdir()), 'asdk-example-'));
  try {
    const page = pageOf(root);
    for (const language of LANGUAGES) {
      const file = path.join(out, `${task}.${language}.html`);
      writeFileSync(file, `${renderPage({ ...page, language })}${String.fromCharCode(10)}`);
      console.log(file);
    }
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
