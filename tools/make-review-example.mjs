#!/usr/bin/env node
// Writes examples/review-page: the page a person gets when the kit asks for a
// review, made from the task of `npm run demo`, in English and in Traditional
// Chinese. The data is the demo's: a fictional project and a scripted agent.
//
// Usage: node tools/make-review-example.mjs [output directory]

import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPage } from '../governance/review/page-html.mjs';
import { tellStory } from './lib/demo-story.mjs';

const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LANGUAGES = ['en', 'zh-TW'];
const exampleName = (language) => `DEMO-001.${language}.html`;

const out = path.resolve(process.argv[2] ?? path.join(KIT, 'examples', 'review-page'));
const root = mkdtempSync(path.join(realpathSync.native(os.tmpdir()), 'asdk-example-'));
try {
  const { page } = tellStory({ root, out: () => {} });
  mkdirSync(out, { recursive: true });
  for (const language of LANGUAGES) {
    writeFileSync(path.join(out, exampleName(language)), `${renderPage({ ...page, language })}${String.fromCharCode(10)}`);
    console.log(path.join(out, exampleName(language)));
  }
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
