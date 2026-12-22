// Minifies the built HTML on Netlify deploys. Replaces
// netlify-plugin-minify-html, whose html-minifier and mkdirp are
// unmaintained and carry advisories with no fix.

const fs = require("node:fs/promises");
const path = require("node:path");
const { minify } = require("html-minifier-terser");

const esbuild = require("esbuild");
// terser comes with html-minifier-terser
const terser = require(
  require.resolve("terser", {
    paths: [path.dirname(require.resolve("html-minifier-terser"))],
  })
);

const CONTEXTS = ["production", "branch-deploy", "deploy-preview"];

// What the old plugin ran: node-minify's html-minifier defaults with
// whitespace, JS and CSS left alone
const OPTIONS = {
  collapseBooleanAttributes: true,
  removeAttributeQuotes: true,
  removeComments: true,
  removeEmptyAttributes: true,
  removeOptionalTags: true,
  removeRedundantAttributes: true,
  removeScriptTypeAttributes: true,
  removeStyleLinkTypeAttributes: true,
  useShortDoctype: true,
};

async function filesEnding(dir, ext) {
  const entries = await fs.readdir(dir, {
    recursive: true,
    withFileTypes: true,
  });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(ext))
    .map((entry) => path.join(entry.parentPath, entry.name));
}
const htmlFiles = (dir) => filesEnding(dir, ".html");

async function minifyAssets(dir) {
  let count = 0;
  for (const file of await filesEnding(dir, ".css")) {
    // No target, so nesting and modern syntax pass through untouched
    const out = await esbuild.transform(await fs.readFile(file, "utf8"), {
      loader: "css",
      minify: true,
      legalComments: "none",
    });
    await fs.writeFile(file, out.code);
    count++;
  }
  for (const file of await filesEnding(dir, ".js")) {
    const code = await fs.readFile(file, "utf8");
    const module = /^\s*(import|export)\b/m.test(code);
    const out = await terser.minify(code, {
      module,
      ecma: 2020,
      compress: { passes: 2 },
      mangle: true,
      format: { comments: false },
    });
    await fs.writeFile(file, out.code);
    count++;
  }
  return count;
}

async function minifyDir(dir) {
  const files = await htmlFiles(dir);
  for (const file of files) {
    const html = await fs.readFile(file, "utf8");
    await fs.writeFile(file, await minify(html, OPTIONS));
  }
  return files.length;
}

module.exports = {
  async onPostBuild({ constants, utils }) {
    if (!CONTEXTS.includes(process.env.CONTEXT)) return;
    try {
      const count = await minifyDir(constants.PUBLISH_DIR);
      console.log(`Minified ${count} HTML files`);
      const { assetHash, stampAssetHash } =
        await import("../../../lib/asset-hash.js");
      const builtHash = await assetHash(constants.PUBLISH_DIR);
      const assets = await minifyAssets(constants.PUBLISH_DIR);
      await stampAssetHash(constants.PUBLISH_DIR, builtHash);
      console.log(`Minified ${assets} CSS and JS files`);
    } catch (error) {
      utils.build.failPlugin("Could not minify the site", { error });
    }
  },
};
