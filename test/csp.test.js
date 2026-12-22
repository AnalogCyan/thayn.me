// The CSP has no 'unsafe-inline'. A browser blocks an inline style or script
// silently apart from a console line, so these guard it at the source.

import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const GRADIENT = path.join(ROOT, "src/capsules/gradient-background");

async function sourceFiles(dir, exts) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await sourceFiles(full, exts)));
    else if (exts.includes(path.extname(entry.name))) out.push(full);
  }
  return out;
}

async function cspDirectives() {
  const toml = await readFile(path.join(ROOT, "netlify.toml"), "utf8");
  const policy = toml.match(/Content-Security-Policy\s*=\s*"([^"]+)"/)?.[1];
  assert.ok(policy, "netlify.toml sets a Content-Security-Policy");
  return Object.fromEntries(
    policy
      .split(";")
      .map((d) => d.trim().split(/\s+/))
      .filter(([name]) => name)
      .map(([name, ...values]) => [name, values])
  );
}

test("the CSP allows no inline styles or scripts", async () => {
  const csp = await cspDirectives();
  for (const directive of ["style-src", "script-src"]) {
    assert.ok(csp[directive], `${directive} is set`);
    assert.ok(
      !csp[directive].includes("'unsafe-inline'"),
      `${directive} has no 'unsafe-inline'`
    );
  }
});

// Fonts and icons are self-hosted and every fetch is same-origin, so nothing
// but img-src (webmention avatars come from any host) may name another origin
test("the CSP allows no third-party styles, fonts, fetches or frames", async () => {
  const csp = await cspDirectives();
  for (const directive of [
    "default-src",
    "style-src",
    "font-src",
    "connect-src",
  ]) {
    assert.deepEqual(csp[directive], ["'self'"], directive);
  }
  assert.deepEqual(csp["frame-src"], ["'none'"]);
  assert.deepEqual(csp["img-src"], ["'self'", "data:", "https:"]);
});

test("config.json loads nothing from another origin", async () => {
  const config = JSON.parse(
    await readFile(path.join(ROOT, "src/config.json"), "utf8")
  );
  const urls = [
    ...Object.values(config.fonts || {}),
    ...Object.values(config.externalResources || {}),
  ]
    .map((resource) => resource.url)
    .filter(Boolean);
  for (const url of urls) {
    assert.doesNotMatch(url, /^(https?:)?\/\//i, url);
  }
});

test("no script writes a style element or style attribute", async () => {
  const banned = [
    /createElement\(\s*["']style["']/,
    /setAttribute\(\s*["']style["']/,
    /\.cssText\s*=/,
    /style=/,
  ];
  for (const file of await sourceFiles(path.join(ROOT, "src"), [".js"])) {
    const js = await readFile(file, "utf8");
    for (const pattern of banned) {
      assert.doesNotMatch(js, pattern, path.relative(ROOT, file));
    }
  }
});

test("no template carries inline styles or inline scripts", async () => {
  const files = await sourceFiles(path.join(ROOT, "src"), [".html"]);
  for (const file of files) {
    const html = await readFile(file, "utf8");
    const where = path.relative(ROOT, file);
    assert.doesNotMatch(html, /<style[\s>]/i, where);
    assert.doesNotMatch(html, /\sstyle\s*=/i, where);
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, where);
    // JSON-LD is data, which script-src does not govern
    for (const [tag] of html.matchAll(/<script\b[^>]*>/gi)) {
      assert.match(tag, /\ssrc=|type="application\/ld\+json"/, where);
    }
  }
});

// Runs the capsule script against a minimal DOM and returns what it wrote.
// frameMs is how long each frame after load takes, or a function of the time.
async function runGradient({
  reducedMotion = false,
  session = {},
  frameMs = 16.7,
  firefox = false,
  webgl = true,
} = {}) {
  const code = await readFile(
    path.join(GRADIENT, "gradient-background.js"),
    "utf8"
  );
  const nodes = Array.from({ length: 4 }, (_, i) => {
    const props = {};
    return {
      props,
      computed: `matrix(1.5, 0, 0, 1.5, ${i}, ${i})`,
      style: {
        animation: "",
        transform: "",
        setProperty: (name, value) => (props[name] = String(value)),
      },
    };
  });
  const store = { ...session };
  const asked = [];
  const frames = [];
  vm.runInNewContext(code, {
    document: {
      readyState: "complete",
      querySelectorAll: () => nodes,
      createElement: (tag) => {
        assert.equal(tag, "canvas");
        return {
          getContext: (...args) => {
            asked.push(args);
            return webgl ? {} : null;
          },
        };
      },
    },
    sessionStorage: {
      getItem: (k) => store[k] ?? null,
      setItem: (k, v) => (store[k] = v),
    },
    window: {
      innerWidth: 1280,
      innerHeight: 800,
      matchMedia: () => ({ matches: reducedMotion }),
    },
    CSS: { supports: () => firefox },
    getComputedStyle: (node) => ({ transform: node.computed }),
    requestAnimationFrame: (callback) => frames.push(callback),
  });
  let now = 0;
  while (frames.length) {
    frames.shift()(
      (now += typeof frameMs === "function" ? frameMs(now) : frameMs)
    );
  }
  return { nodes, store, asked };
}

const settled = ({ nodes }) =>
  nodes.every(
    ({ style, computed }) =>
      style.animation === "none" && style.transform === computed
  );

test("every property the drift keyframes read is set on each node", async () => {
  const css = await readFile(
    path.join(GRADIENT, "gradient-background.css"),
    "utf8"
  );
  const keyframes = css.match(/@keyframes ambient-float\s*{[\s\S]*?\n}/)?.[0];
  assert.ok(keyframes, "the stylesheet defines @keyframes ambient-float");
  const read = new Set(
    [...keyframes.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1])
  );
  assert.equal(read.size, 12);

  const { nodes } = await runGradient();
  for (const node of nodes) {
    assert.deepEqual(new Set(Object.keys(node.props)), read);
    for (const name of read) {
      assert.ok(Number.isFinite(parseFloat(node.props[name])), name);
    }
    // The first keyframe starts where the resting transform puts the node
    assert.equal(
      node.style.transform,
      `translate(${node.props["--float-x0"]}, ${node.props["--float-y0"]})`
    );
  }
});

test("the nodes drift in steps they all take together", async () => {
  const { nodes } = await runGradient();
  const stepMs = nodes.map(({ style }) => {
    const seconds = style.animation.match(
      /^ambient-float ([\d.]+)s ease-in-out infinite$/
    )?.[1];
    const stops = style.animationTimingFunction
      .match(/^linear\((.+)\)$/)[1]
      .split(",");
    assert.match(stops[0], /^0 0% /);
    assert.match(stops.at(-1), / 100%$/);
    return (seconds * 1000) / 4 / stops.length;
  });
  for (const ms of stepMs) assert.ok(Math.abs(ms - 100) < 1e-6, String(ms));
});

test("a machine that draws in time keeps drifting and is asked nothing", async () => {
  const run = await runGradient();
  assert.ok(!settled(run));
  assert.deepEqual(run.asked, []);
});

test("a machine that draws late settles, and stays settled on the next page", async () => {
  const run = await runGradient({ frameMs: 40 });
  assert.ok(settled(run));
  const next = await runGradient({ session: run.store });
  assert.ok(settled(next));
  assert.deepEqual(next.nodes[0].props, {});
});

test("a stutter right after load does not stop the drift", async () => {
  const run = await runGradient({ frameMs: (now) => (now < 900 ? 45 : 16.7) });
  assert.ok(!settled(run));
});

test("Firefox settles when it has no GPU, and only then", async () => {
  assert.ok(settled(await runGradient({ firefox: true, webgl: false })));
  assert.ok(!settled(await runGradient({ firefox: true })));
});

test("reduced motion places the nodes but does not animate them", async () => {
  const slow = await runGradient({ frameMs: 40 });
  for (const session of [{}, slow.store]) {
    const { nodes } = await runGradient({ reducedMotion: true, session });
    for (const node of nodes) {
      assert.match(node.style.transform, /^translate\(/);
      assert.equal(node.style.animation, "");
      assert.deepEqual(node.props, {});
    }
  }
});

test("a cached layout is reused so navigation does not reshuffle", async () => {
  const first = await runGradient();
  const second = await runGradient({ session: first.store });
  assert.deepEqual(
    second.nodes.map((n) => n.props),
    first.nodes.map((n) => n.props)
  );
});
