import test from "node:test";
import assert from "node:assert/strict";
import {
  readHeaders,
  codexData,
  claudeData,
  checkEffort,
  discover,
} from "./providers.js";
import { pick } from "./worker.js";

test("API preserves measured zero, per-model windows, explicit retry and reset times", () => {
  const a = {};
  const headers = new Headers({
    "x-ratelimit-remaining-tokens": "0",
    "x-ratelimit-limit-tokens": "2000",
    "x-ratelimit-reset-tokens": "2m3.5s",
    "retry-after-ms": "500",
  });
  assert.equal(readHeaders(a, "example", headers, 1000), 0.5);
  assert.deepEqual(a.quota, {
    at: 1000,
    model: "example",
    windows: [{ unit: "tokens", remaining: 0, limit: 2000, reset: 124500 }],
  });
  headers.delete("retry-after-ms");
  assert.equal(readHeaders(a, "example", headers, 1000), 123.5);
});
test("Codex reports all account windows and visible models only", () => {
  const info = codexData({
    limits: {
      rateLimitsByLimitId: {
        codex: {
          primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: 50 },
          secondary: { usedPercent: 85, windowDurationMins: 10080 },
        },
      },
    },
    models: [
      {
        id: "demo",
        isDefault: true,
        defaultReasoningEffort: "low",
        supportedReasoningEfforts: [
          { reasoningEffort: "low" },
          { reasoningEffort: "ultra" },
        ],
      },
      {
        model: "private",
        hidden: true,
        supportedReasoningEfforts: [{ reasoningEffort: "high" }],
      },
    ],
  });
  assert.deepEqual(info.models, ["demo"]);
  assert.deepEqual(info.efforts, {
    demo: { levels: ["low", "ultra"], default: "low" },
  });
  assert.equal(checkEffort(info, "", "ultra"), "ultra");
  assert.throws(() => checkEffort(info, "demo", "high"), /рассуждений/);
  assert.throws(() => checkEffort(undefined, "", "low"), /рассуждений/);
  assert.equal(info.windows.length, 2);
  assert.equal(info.windows[0].reset, 50000);
  assert.equal(info.windows[0].used, 0);
});
test("Claude stream separates the result and reported quota from tool traffic", () => {
  const a = {};
  assert.equal(
    claudeData(
      a,
      { id: "p" },
      '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","rateLimitType":"five_hour","utilization":0.41,"resetsAt":400}}\n{"type":"result","result":"DONE: ok"}',
    ),
    "DONE: ok",
  );
  assert.equal(a.quota.windows[0].used, 41);
  assert.equal(a.quota.windows[0].reset, 400000);
});
test("reviewer cannot write, self-approve or be replaced when busy", () => {
  const agents = ["a", "b"].map((id) => ({
    id,
    enabled: true,
    until: 0,
    last: 0,
  }));
  const job = { reviewer: "a" };
  assert.equal(pick(agents, job, new Set()).id, "b");
  job.candidate = "draft";
  job.author = "b";
  assert.equal(pick(agents, job, new Set()).id, "a");
  assert.equal(pick(agents, job, new Set(["a"])), undefined);
  job.author = "a";
  assert.equal(pick(agents, job, new Set()), undefined);
});

test("Codex keeps the last measurement on RPC failure and clears only a measured quota pause", async () => {
  const agent = { type: "codex", until: 0 };
  const resetsAt = Math.ceil(Date.now() / 1000) + 3600;
  const refresh = (usedPercent) =>
    discover(agent, async () =>
      JSON.stringify({
        limits: {
          rateLimits: {
            primary: { usedPercent, resetsAt, windowDurationMins: 300 },
          },
        },
        models: [{ model: "demo", isDefault: true }],
      }),
    );
  await refresh(100);
  const old = agent.quota;
  assert.equal(agent.until, resetsAt * 1000);
  await refresh(undefined);
  assert.equal(agent.quota, old);
  assert.equal(agent.quotaError, true);
  await refresh(5);
  assert.equal(agent.quotaError, false);
  assert.equal(agent.until, 0);
  agent.until = Date.now() + 15000;
  await refresh(7);
  assert.ok(agent.until > Date.now());
});
