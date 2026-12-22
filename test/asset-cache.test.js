// netlify.toml caches some CSS and JS as immutable. That is only safe while
// every reference to them carries a ?v= that changes with their bytes, so
// this builds a copy of the site and checks both.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { assetHash } from "../lib/asset-hash.js";
import minifyPlugin from "../netlify/plugins/minify-html/index.cjs";

const run = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, "..");

// Paths netlify.toml marks immutable, except media, whose file names carry
// their own hash
async function immutableRules() {
  const toml = await readFile(path.join(ROOT, "netlify.toml"), "utf8");
  return toml
    .split("[[headers]]")
    .slice(1)
    .map((block) => ({
      for: block.match(/^for\s*=\s*"([^"]+)"/m)?.[1],
      cache: block.match(/^Cache-Control\s*=\s*"([^"]+)"/m)?.[1] || "",
    }))
    .filter((rule) => /\bimmutable\b/.test(rule.cache))
    .map((rule) => rule.for)
    .filter((rule) => !rule.startsWith("/media/"));
}

const ruleMatches = (rule, urlPath) =>
  rule.endsWith("/*")
    ? urlPath.startsWith(rule.slice(0, -1))
    : urlPath === rule;

async function site() {
  const dir = await mkdtemp(path.join(tmpdir(), "asset-cache-test-"));
  for (const name of ["build.js", "package.json", "lib", "tools", "src"]) {
    await cp(path.join(ROOT, name), path.join(dir, name), { recursive: true });
  }
  await symlink(
    path.join(ROOT, "node_modules"),
    path.join(dir, "node_modules")
  );
  // A capsule no page uses yet, so a page can start using it later
  const probe = path.join(dir, "src/capsules/cache-probe");
  await mkdir(probe);
  await writeFile(
    path.join(probe, "cache-probe.html"),
    '<p class="cache-probe">probe</p>\n'
  );
  await writeFile(
    path.join(probe, "cache-probe.css"),
    ".cache-probe { outline: 1px solid; }\n"
  );
  const build = () =>
    run(process.execPath, ["build.js"], {
      cwd: dir,
      env: {
        ...process.env,
        BLOG_INCLUDE_DRAFTS: "",
        CONTEXT: "",
        OG_CARD_CACHE_DIR: path.join(dir, "og-cache"),
      },
    });
  return { dir, build, public: path.join(dir, "public") };
}

// Netlify minifies the CSS and JS after the build
async function minify(publicDir) {
  const { CONTEXT } = process.env;
  process.env.CONTEXT = "production";
  try {
    await minifyPlugin.onPostBuild({
      constants: { PUBLISH_DIR: publicDir },
      utils: {
        build: {
          failPlugin(message, { error }) {
            throw error;
          },
        },
      },
    });
  } finally {
    if (CONTEXT === undefined) delete process.env.CONTEXT;
    else process.env.CONTEXT = CONTEXT;
  }
}

async function builtFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path
        .relative(dir, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/")
    );
}

const TEXT = /\.(html|xml|js|css|json|txt|webmanifest)$/;
const ABSOLUTE_REF =
  /(?:https?:\/\/[a-z0-9.-]+)?(\/[\w./-]+\.(?:css|js))(\?v=([\w-]+))?/gi;
const RELATIVE_REF =
  /(?:href|src)=["']?(?!\/|https?:|data:|#)([^"'\s>]+\.(?:css|js))\b|\bfrom\s*["'](?!\/|https?:)([^"']+\.(?:css|js))["']/gi;

async function assetHashes(publicDir, rules) {
  const hashes = new Set();
  const problems = [];
  for (const file of await builtFiles(publicDir)) {
    if (!TEXT.test(file) || file.startsWith("media/")) continue;
    const text = await readFile(path.join(publicDir, file), "utf8");
    for (const [, urlPath, , hash] of text.matchAll(ABSOLUTE_REF)) {
      if (!rules.some((rule) => ruleMatches(rule, urlPath))) continue;
      if (hash) hashes.add(hash);
      else problems.push(`${file}: ${urlPath} has no ?v=`);
    }
    for (const match of text.matchAll(RELATIVE_REF)) {
      problems.push(`${file}: relative ${match[1] || match[2]}`);
    }
  }
  return { hashes, problems };
}

test("immutable CSS and JS are always linked with a hash of their bytes", async (t) => {
  const rules = await immutableRules();
  assert.ok(rules.includes("/styles.css"), "styles.css is not immutable");

  const s = await site();
  t.after(() => rm(s.dir, { recursive: true, force: true }));
  await s.build();

  const stylesBefore = await readFile(path.join(s.public, "styles.css"));
  const files = await builtFiles(s.public);
  for (const rule of rules) {
    const matched = files.filter((file) => ruleMatches(rule, `/${file}`));
    assert.ok(matched.length, `${rule} matches nothing in the build`);
    // The build hashes only CSS and JS
    for (const file of matched) {
      assert.match(file, /\.(css|js)$/, `${file} is immutable but unhashed`);
    }
  }

  const first = await assetHashes(s.public, rules);
  assert.deepEqual(first.problems, []);
  assert.equal(first.hashes.size, 1, [...first.hashes].join(", "));
  const [hash] = first.hashes;
  assert.equal(hash, await assetHash(s.public));

  await minify(s.public);
  const minified = await assetHashes(s.public, rules);
  assert.deepEqual(minified.problems, []);
  assert.deepEqual([...minified.hashes], [await assetHash(s.public)]);
  assert.notEqual([...minified.hashes][0], hash, "nothing was minified");

  // Only the page changes, but the bundle now carries the probe's CSS
  const about = path.join(s.dir, "src/pages/about.html");
  const html = await readFile(about, "utf8");
  await writeFile(
    about,
    html.replace("</main>", '<drop capsule="cache-probe"></drop></main>')
  );
  await s.build();

  const stylesAfter = await readFile(path.join(s.public, "styles.css"));
  assert.notDeepEqual(stylesAfter, stylesBefore, "the probe never bundled");
  const second = await assetHashes(s.public, rules);
  assert.deepEqual(second.problems, []);
  assert.equal(second.hashes.size, 1);
  assert.notEqual([...second.hashes][0], hash, "new bytes kept the old ?v=");
});
