// Footnote back links: each one names the number the reader sees, not the
// label in the Markdown source.

import assert from "node:assert/strict";
import test from "node:test";
import { Marked } from "marked";
import { footnotes } from "../lib/footnotes.js";

function render(markdown) {
  return new Marked({ gfm: true }).use(footnotes()).parse(markdown);
}

function backrefLabels(html) {
  return [...html.matchAll(/data-footnote-backref aria-label="([^"]*)"/g)].map(
    ([, label]) => label
  );
}

test("back links follow display order, not source labels", () => {
  const html = render(
    [
      "One[^1], two[^named], three[^2].",
      "",
      "[^1]: First.",
      "[^2]: Third.",
      "[^named]: Second.",
    ].join("\n")
  );
  assert.deepEqual(backrefLabels(html), [
    "Back to reference 1",
    "Back to reference 2",
    "Back to reference 3",
  ]);
  // The visible markers and ids are the plugin's own, left alone
  assert.match(html, /<li id="footnote-named">/);
  assert.match(html, /href="#footnote-ref-named"/);
});

test("a note cited more than once names which citation each link returns to", () => {
  const html = render(
    [
      "A[^a], b[^b], again[^b], and again[^b].",
      "",
      "[^a]: A.",
      "[^b]: B.",
    ].join("\n")
  );
  assert.deepEqual(backrefLabels(html), [
    "Back to reference 1",
    "Back to reference 2",
    "Back to reference 2-2",
    "Back to reference 2-3",
  ]);
  assert.match(html, /aria-label="Back to reference 2-3">↩<sup>3<\/sup><\/a>/);
});

test("lists inside a note don't shift the numbering", () => {
  const html = render(
    [
      "A[^a] and b[^b].",
      "",
      "[^a]: Intro",
      "    - one",
      "    - two",
      "",
      "[^b]: B.",
    ].join("\n")
  );
  assert.deepEqual(backrefLabels(html), [
    "Back to reference 1",
    "Back to reference 2",
  ]);
});
