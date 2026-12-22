// robots.txt and the bots edge function state one crawler policy: the edge
// turns away only agents robots.txt disallows, and never one it allows.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import agents from "../netlify/edge-functions/bots/agents.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

async function robotsRules() {
  const text = await readFile(
    path.join(ROOT, "src/static/.well-known/robots.txt"),
    "utf8"
  );
  const rules = new Map();
  let agent = null;
  for (const line of text.split("\n")) {
    const [key, value] = line.split(":").map((part) => part.trim());
    if (/^user-agent$/i.test(key)) agent = value.toLowerCase();
    else if (agent && /^(allow|disallow)$/i.test(key) && value === "/") {
      rules.set(agent, key.toLowerCase());
    }
  }
  return rules;
}

const blockedBy = (userAgent) =>
  agents.find((agent) => userAgent.toLowerCase().includes(agent.pattern));

test("the edge blocks only agents robots.txt disallows", async () => {
  const rules = await robotsRules();
  const disallowed = [...rules].filter(([, rule]) => rule === "disallow");
  for (const agent of agents) {
    assert.ok(
      disallowed.some(([name]) => name.includes(agent.pattern)),
      `${agent.name} is blocked at the edge but not in robots.txt`
    );
  }
});

test("agents robots.txt allows get through the edge", async () => {
  const rules = await robotsRules();
  const allowed = [...rules]
    .filter(([name, rule]) => rule === "allow" && name !== "*")
    .map(([name]) => name);
  assert.ok(allowed.includes("kagibot"), "robots.txt does not allow KagiBot");
  for (const name of allowed) {
    assert.equal(blockedBy(name)?.name, undefined, `${name} is blocked`);
  }
  assert.equal(
    blockedBy("Mozilla/5.0 (compatible; Kagibot/1.0; +https://kagi.com/bot)"),
    undefined
  );
  assert.equal(
    blockedBy(
      "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)"
    )?.pattern,
    "gptbot"
  );
});
