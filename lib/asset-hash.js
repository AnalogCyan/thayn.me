// The ?v= on CSS and JS links. Those files are cached as immutable, so it is
// a hash of their bytes: build.js stamps it, and the minify-html plugin
// stamps it again once it has rewritten them.

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

async function builtFiles(dir) {
  const entries = await fs.readdir(dir, {
    withFileTypes: true,
    recursive: true,
  });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(dir, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/")
    )
    .sort();
}

export async function assetHash(dir) {
  const hash = crypto.createHash("sha1");
  for (const file of await builtFiles(dir)) {
    if (!/\.(css|js)$/.test(file) || file.startsWith("media/")) continue;
    hash.update(file);
    hash.update(await fs.readFile(path.join(dir, file)));
  }
  return hash.digest("hex").slice(0, 8);
}

// Swaps the ?v= the pages carry now for the hash of the files as they are
export async function stampAssetHash(dir, current) {
  const hash = await assetHash(dir);
  for (const file of await builtFiles(dir)) {
    if (!file.endsWith(".html")) continue;
    const full = path.join(dir, file);
    const html = await fs.readFile(full, "utf8");
    if (!html.includes(`?v=${current}`)) continue;
    await fs.writeFile(full, html.replaceAll(`?v=${current}`, `?v=${hash}`));
  }
}
