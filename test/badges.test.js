// CSS can't stop a GIF, so every animated badge needs a still for readers who
// ask for reduced motion.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { parse } from "parse5";

const SRC = path.resolve(import.meta.dirname, "../src");
const file = (url) => readFile(path.join(SRC, "static", url));

function images(node, found = []) {
  if (node.nodeName === "img") found.push(node);
  for (const child of node.childNodes || []) images(child, found);
  return found;
}
const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;

test("animated badges have a same-size still for reduced motion", async () => {
  const html = await readFile(path.join(SRC, "pages/index.html"), "utf8");
  let animated = 0;
  for (const img of images(parse(html))) {
    const src = attr(img, "src");
    if (!src.endsWith(".gif")) continue;
    const gif = await file(src);
    // The loop extension, which only animations carry
    if (!gif.includes("NETSCAPE2.0")) continue;
    animated += 1;
    const source = img.parentNode.childNodes.find(
      (node) =>
        node.nodeName === "source" &&
        attr(node, "media") === "(prefers-reduced-motion: reduce)"
    );
    assert.ok(source, `${src} has a still`);
    const still = await file(attr(source, "srcset"));
    assert.deepEqual(
      [still.readUInt32BE(16), still.readUInt32BE(20)],
      [gif.readUInt16LE(6), gif.readUInt16LE(8)],
      src
    );
  }
  assert.ok(animated > 0);
});
