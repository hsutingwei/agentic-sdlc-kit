import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matches } from '../../src/search.mjs';

const cp = (...codes) => String.fromCodePoint(...codes);

test('a search ignores letter case', () => {
  assert.equal(matches('Quarterly Report', 'report'), true);
  assert.equal(matches('quarterly report', 'REPORT'), true);
  assert.equal(matches('été à Paris', 'ÉTÉ'), true);
  assert.equal(matches('Quarterly Report', 'budget'), false);
});

test('a search ignores letter case for the Greek sigma, inside a word and at its end', () => {
  const odysseas = cp(0x39f, 0x3b4, 0x3c5, 0x3c3, 0x3c3, 0x3ad, 0x3b1, 0x3c2); // capital O, then small letters, final sigma last
  const small = cp(0x3bf, 0x3b4, 0x3c5, 0x3c3); // its first four letters, small, ending in sigma
  const capital = cp(0x39f, 0x394, 0x3a5, 0x3a3); // the same four letters as capitals
  assert.equal(matches(odysseas, small), true);
  assert.equal(matches(odysseas, capital), true, 'a capital sigma at the end of the query is the sigma inside the title');
  assert.equal(matches(odysseas.toUpperCase(), odysseas), true, 'the final sigma of the query is the capital sigma of the title');
});

test('a search ignores letter case for the sharp s, which has a capital form of its own', () => {
  const small = cp(0xdf);
  const capital = cp(0x1e9e);
  assert.equal(matches(`Stra${small}e`, `STRA${capital}E`), true);
  assert.equal(matches(`STRA${capital}E`, `stra${small}e`), true);
});

test('a search ignores the Unicode form', () => {
  const composed = cp(0xe9); // é as one code point
  const decomposed = `e${cp(0x301)}`; // e and a combining accent
  assert.equal(matches(`caf${decomposed}`, `caf${composed}`), true);
  assert.equal(matches(`caf${composed}`, `caf${decomposed}`), true);
  assert.equal(matches('ＡＢＣ商事', 'abc'), true, 'full-width letters match half-width ones');
});

test('a search finds CJK text', () => {
  assert.equal(matches('買牛奶', '牛奶'), true);
  assert.equal(matches('買牛奶', '豆漿'), false);
});
