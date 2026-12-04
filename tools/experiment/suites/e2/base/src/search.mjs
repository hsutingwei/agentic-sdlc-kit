// Matching a title against the text of a search.

// The Greek sigma has two small forms: one inside a word and one at its end.
const SIGMA = String.fromCodePoint(0x3c3);
const FINAL_SIGMA = String.fromCodePoint(0x3c2);

// One way of writing for texts that differ only in their Unicode form or in the
// case of their letters. Lower-casing writes a capital sigma at the end of a
// text as the final form, so both small forms are made the same afterwards.
const fold = (text) => text.normalize('NFKC').toLowerCase().replaceAll(FINAL_SIGMA, SIGMA);

/** True when `title` contains `query`, whatever the letter case or the Unicode form. */
export function matches(title, query) {
  return fold(title).includes(fold(query));
}
