// Serves webmention.io data for a target page on this site

const ALLOWED_TARGET_HOST_SUFFIXES = [".thayn.me", ".thayn.netlify.app"];
const MAX_TARGET_LENGTH = 2048;
const FULL_CACHE_CONTROL = "public, max-age=30";
const COUNT_CACHE_CONTROL = "public, max-age=120";
const UPSTREAM_TIMEOUT_MS = 5000;

function hasAllowedHost(hostname) {
  const host = `.${String(hostname || "")
    .trim()
    .toLowerCase()}`;
  if (!host || host === ".") return false;
  return ALLOWED_TARGET_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

function isPrivateMention(item) {
  if (!item) return false;
  const candidates = [
    item["wm-private"],
    item.wmPrivate,
    item.private,
    item.visibility,
  ];

  return candidates.some((value) => {
    if (value === true || value === 1) return true;
    if (typeof value !== "string") return false;
    const normalized = value.trim().toLowerCase();
    return (
      normalized === "1" ||
      normalized === "true" ||
      normalized === "private" ||
      normalized === "yes"
    );
  });
}

function sanitizeMentionsPayload(payload) {
  const base = payload && typeof payload === "object" ? payload : {};
  const items = Array.isArray(base.children) ? base.children : [];
  const children = items.filter((item) => !isPrivateMention(item));
  return { ...base, children };
}

// The kinds the post page shows, so both counts agree
const COUNTED_PROPERTIES = new Set([
  "in-reply-to",
  "like-of",
  "repost-of",
  "mention-of",
  "bookmark-of",
]);

function countMentions(payload) {
  const sanitized = sanitizeMentionsPayload(payload);
  return sanitized.children.filter((item) =>
    COUNTED_PROPERTIES.has(item?.["wm-property"])
  ).length;
}

function isAllowedTarget(target) {
  const raw = String(target || "").trim();
  if (!raw || raw.length > MAX_TARGET_LENGTH) return false;

  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  if (!["http:", "https:"].includes(url.protocol)) return false;
  if (url.username || url.password) return false;
  if (url.port) return false;
  return hasAllowedHost(url.hostname);
}

export const handler = async (event) => {
  if (event.httpMethod !== "GET") {
    return {
      statusCode: 405,
      headers: { Allow: "GET" },
      body: "Method Not Allowed",
    };
  }

  const target = event.queryStringParameters?.target;
  const mode = String(event.queryStringParameters?.mode || "").toLowerCase();
  const wantsCount =
    mode === "count" || event.queryStringParameters?.count === "1";
  if (!target || !isAllowedTarget(target)) {
    return {
      statusCode: 400,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "Invalid target" }),
    };
  }

  const apiUrl = new URL("https://webmention.io/api/mentions.jf2");
  apiUrl.searchParams.set("target", target);
  // The API pages at 20 by default, which would cap every count at 20
  apiUrl.searchParams.set("per-page", "1000");
  const token = process.env.WEBMENTION_IO_TOKEN;
  if (token) {
    apiUrl.searchParams.set("token", token);
  }

  try {
    const res = await fetch(apiUrl.toString(), {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    if (!res.ok) {
      const upstreamBody = await res.text();
      console.warn("webmentions upstream error", {
        status: res.status,
        body: (token
          ? upstreamBody.replaceAll(token, "[token]")
          : upstreamBody
        ).slice(0, 300),
      });
      return {
        statusCode: res.status,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": FULL_CACHE_CONTROL,
        },
        body: JSON.stringify({ error: "Webmention upstream request failed" }),
      };
    }

    const payload = await res.json();
    const sanitizedPayload = sanitizeMentionsPayload(payload);
    if (!wantsCount) {
      return {
        statusCode: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": FULL_CACHE_CONTROL,
        },
        body: JSON.stringify(sanitizedPayload),
      };
    }

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": COUNT_CACHE_CONTROL,
      },
      body: JSON.stringify({ count: countMentions(sanitizedPayload) }),
    };
  } catch {
    return {
      statusCode: 502,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "Upstream fetch failed" }),
    };
  }
};
