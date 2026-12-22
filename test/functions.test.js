// The Last.fm and webmentions functions with fetch stubbed: nothing here
// leaves the box.

import assert from "node:assert/strict";
import test, { afterEach, beforeEach, mock } from "node:test";
import { handler as lastfm } from "../netlify/functions/lastfm-now-playing.js";
import { handler as webmentions } from "../netlify/functions/webmentions.js";

const KEY = "test-lastfm-key-0123456789";
const TOKEN = "test-webmention-token-0123456789";
const realTimeout = AbortSignal.timeout.bind(AbortSignal);
const savedEnv = {
  LASTFM_API_KEY: process.env.LASTFM_API_KEY,
  WEBMENTION_IO_TOKEN: process.env.WEBMENTION_IO_TOKEN,
};

let warn;

beforeEach(() => {
  process.env.LASTFM_API_KEY = KEY;
  process.env.WEBMENTION_IO_TOKEN = TOKEN;
  warn = mock.method(console, "warn", () => {});
});

afterEach(() => {
  mock.restoreAll();
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const get = (query) => ({ httpMethod: "GET", queryStringParameters: query });

function stubFetch(respond) {
  return mock.method(globalThis, "fetch", async (url, init = {}) => {
    assert.ok(init.signal instanceof AbortSignal, "fetch without a timeout");
    return respond(new URL(url), init);
  });
}

// Shortens the functions' timeout and leaves fetch hanging until it fires
function stubHangingFetch() {
  const timeout = mock.method(AbortSignal, "timeout", (ms) => {
    assert.ok(ms > 0 && ms <= 10_000, `timeout of ${ms} ms`);
    return realTimeout(20);
  });
  const fetch = stubFetch(
    (url, { signal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      })
  );
  return { fetch, timeout };
}

const jsonResponse = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const logged = () => JSON.stringify(warn.mock.calls.map((c) => c.arguments));

test("lastfm: returns now playing and recent tracks", async () => {
  const fetch = stubFetch((url) => {
    assert.equal(url.origin, "https://ws.audioscrobbler.com");
    assert.equal(url.searchParams.get("api_key"), KEY);
    assert.equal(url.searchParams.get("user"), "AnalogCyan");
    return jsonResponse(200, {
      recenttracks: {
        track: [
          {
            name: "Now",
            artist: { "#text": "Artist" },
            album: { "#text": "Album" },
            url: "https://www.last.fm/music/Artist/_/Now",
            image: [{ "#text": "https://lastfm.freetls.fastly.net/i/a.png" }],
            "@attr": { nowplaying: "true" },
          },
          {
            name: "Before",
            artist: { "#text": "Artist" },
            url: "https://evil.example/x",
            date: { uts: "1700000000" },
          },
        ],
      },
    });
  });

  const res = await lastfm(get({}));
  assert.equal(res.statusCode, 200);
  assert.equal(fetch.mock.callCount(), 1);
  const body = JSON.parse(res.body);
  assert.equal(body.nowPlaying.active, true);
  assert.equal(body.nowPlaying.track.name, "Now");
  assert.match(body.nowPlaying.track.image, /^\/\.netlify\/images\?/);
  assert.equal(body.recent.length, 1);
  assert.equal(body.recent[0].url, "", "kept a non-Last.fm link");
  assert.equal(body.recent[0].dateUts, 1700000000);
  assert.ok(!res.body.includes(KEY));
  assert.equal(warn.mock.callCount(), 0);
});

test("lastfm: logs Last.fm's error code and message, not the key", async () => {
  stubFetch(() =>
    jsonResponse(403, {
      error: 10,
      message: `Invalid API key ${KEY} - You must be granted a valid key by last.fm`,
    })
  );

  const res = await lastfm(get({}));
  assert.equal(res.statusCode, 502);
  assert.deepEqual(JSON.parse(res.body), {
    error: "Last.fm upstream request failed",
  });
  assert.equal(warn.mock.callCount(), 1);
  const [, detail] = warn.mock.calls[0].arguments;
  assert.equal(detail.status, 403);
  assert.equal(detail.code, 10);
  assert.match(detail.message, /Invalid API key/);
  assert.ok(!logged().includes(KEY), "logged the API key");
  assert.ok(!logged().includes("audioscrobbler"), "logged the URL");
});

test("lastfm: an error body from something in between can't log the key", async () => {
  stubFetch((url) => jsonResponse(502, { error: `cannot reach ${url.href}` }));

  const res = await lastfm(get({}));
  assert.equal(res.statusCode, 502);
  assert.equal(warn.mock.calls[0].arguments[1].status, 502);
  assert.ok(!logged().includes(KEY), "logged the API key");
  assert.ok(!logged().includes("audioscrobbler"), "logged the URL");
});

test("lastfm: logs the status when the error body is not JSON", async () => {
  stubFetch(() => new Response("<html>Bad Gateway</html>", { status: 502 }));

  const res = await lastfm(get({}));
  assert.equal(res.statusCode, 502);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(warn.mock.calls[0].arguments[1].status, 502);
});

test("lastfm: gives up on a hung upstream", async () => {
  const { fetch, timeout } = stubHangingFetch();

  const res = await lastfm(get({}));
  assert.equal(res.statusCode, 502);
  assert.deepEqual(JSON.parse(res.body), { error: "Last.fm fetch failed" });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(timeout.mock.callCount(), 1);
  assert.equal(warn.mock.calls[0].arguments[1].name, "TimeoutError");
  assert.ok(!logged().includes(KEY), "logged the API key");
});

test("lastfm: answers 503 without calling Last.fm when the key is missing", async () => {
  delete process.env.LASTFM_API_KEY;
  const fetch = stubFetch(() => assert.fail("called Last.fm"));

  const res = await lastfm(get({}));
  assert.equal(res.statusCode, 503);
  assert.equal(fetch.mock.callCount(), 0);
});

test("lastfm: only GET is allowed", async () => {
  const res = await lastfm({ httpMethod: "POST" });
  assert.equal(res.statusCode, 405);
});

const TARGET = "https://thayn.me/blog/eternal-october/";
const mentions = {
  type: "feed",
  children: [
    { "wm-property": "like-of", url: "https://a.example/1" },
    { "wm-property": "in-reply-to", url: "https://a.example/2" },
    {
      "wm-property": "like-of",
      "wm-private": true,
      url: "https://a.example/3",
    },
    { "wm-property": "rsvp", url: "https://a.example/4" },
  ],
};

test("webmentions: returns public mentions and counts them", async () => {
  const fetch = stubFetch((url) => {
    assert.equal(url.origin, "https://webmention.io");
    assert.equal(url.searchParams.get("target"), TARGET);
    assert.equal(url.searchParams.get("token"), TOKEN);
    return jsonResponse(200, mentions);
  });

  const full = await webmentions(get({ target: TARGET }));
  assert.equal(full.statusCode, 200);
  const body = JSON.parse(full.body);
  assert.equal(body.children.length, 3, "kept a private mention");

  const count = await webmentions(get({ target: TARGET, mode: "count" }));
  assert.deepEqual(JSON.parse(count.body), { count: 2 });
  assert.equal(fetch.mock.callCount(), 2);
});

test("webmentions: passes an upstream error through and logs it", async () => {
  stubFetch((url) =>
    jsonResponse(429, { error: "rate limited", request: url.href })
  );

  const res = await webmentions(get({ target: TARGET }));
  assert.equal(res.statusCode, 429);
  assert.deepEqual(JSON.parse(res.body), {
    error: "Webmention upstream request failed",
  });
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(warn.mock.calls[0].arguments[1].status, 429);
  assert.ok(!logged().includes(TOKEN), "logged the token");
});

test("webmentions: gives up on a hung upstream", async () => {
  const { fetch, timeout } = stubHangingFetch();

  const res = await webmentions(get({ target: TARGET }));
  assert.equal(res.statusCode, 502);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(timeout.mock.callCount(), 1);
});

test("webmentions: works without a token, just without one in the URL", async () => {
  delete process.env.WEBMENTION_IO_TOKEN;
  stubFetch((url) => {
    assert.equal(url.searchParams.has("token"), false);
    return jsonResponse(200, mentions);
  });

  const res = await webmentions(get({ target: TARGET }));
  assert.equal(res.statusCode, 200);
});

test("webmentions: refuses targets off the site without calling out", async () => {
  const fetch = stubFetch(() => assert.fail("called webmention.io"));

  for (const target of [
    undefined,
    "https://example.com/",
    "https://thayn.me.example.com/",
    "https://user:pass@thayn.me/",
    "https://thayn.me:8443/",
    "javascript:alert(1)",
  ]) {
    const res = await webmentions(get({ target }));
    assert.equal(res.statusCode, 400, `allowed ${target}`);
  }
  assert.equal(fetch.mock.callCount(), 0);
});
