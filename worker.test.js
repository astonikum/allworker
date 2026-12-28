import test from "node:test";
import assert from "node:assert/strict";
import { pick, context, execute, settings, modelArgs } from "./worker.js";
import { createServer } from "node:http";
test("auto excludes busy, paused and limited providers and respects a pinned agent", () => {
  const agents = ["a", "b", "c", "d"].map((id, i) => ({
    id,
    enabled: i !== 2,
    last: i,
    until: i === 0 ? 100 : 0,
  }));
  const busy = new Set(["b"]);
  assert.equal(pick(agents, {}, busy, 50).id, "d");
  assert.equal(pick(agents, { target: "a" }, busy, 50), undefined);
  assert.equal(pick(agents, { target: "a" }, busy, 100).id, "a");
});
test("context keeps rules, current correction and recent results only", () => {
  const j = { text: "TASK", notes: "FIX" };
  const p = {
    rules: "RULE",
    jobs: [
      ...Array.from({ length: 6 }, (_, i) => ({
        status: "done",
        text: "msg" + i,
        answer: "answer",
      })),
      j,
      { text: "future", status: "done", answer: "" },
    ],
  };
  const prompt = context(p, j);
  assert.match(prompt, /RULE.*msg5.*TASK.*FIX/s);
  assert.doesNotMatch(prompt, /msg0|future/);
});
test("effort stays with its model and an explicit choice overrides the agent", () => {
  const a = { defaultModel: "demo", effort: "high" };
  assert.equal(settings(a).effort, "high");
  assert.equal(settings(a, { model: "other" }).effort, "");
  assert.equal(settings(a, { effort: "" }).effort, "");
  const { model, effort } = settings(a, { effort: "low" });
  assert.deepEqual(modelArgs("codex", model, effort), [
    "--model",
    "demo",
    "-c",
    'model_reasoning_effort="low"',
  ]);
  assert.deepEqual(modelArgs("claude", "opus", "max"), [
    "--model",
    "opus",
    "--effort",
    "max",
  ]);
  assert.deepEqual(modelArgs("codex", undefined, ""), []);
});
test("API observes retry-after, then returns a question", async (t) => {
  let n = 0;
  const server = createServer((req, res) => {
    if (!n++) {
      res.writeHead(429, { "retry-after": "15" });
      return res.end();
    }
    res.end(
      JSON.stringify({
        choices: [{ message: { content: "QUESTION: Which branch?" } }],
      }),
    );
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => server.close());
  const j = { text: "task", notes: "" };
  const invoke = () =>
    execute(
      { type: "api", url: "http://127.0.0.1:" + server.address().port },
      { jobs: [j] },
      j,
      new AbortController().signal,
    );
  await assert.rejects(invoke(), { delay: 15 });
  assert.match(await invoke(), /^QUESTION:/);
});
test("an unconnected CLI cannot take tasks", () => {
  const a = { id: "cli", type: "codex", enabled: true, until: 0 };
  assert.equal(pick([a], {}, new Set()), undefined);
  a.auth = { tokens: { access_token: "test" } };
  assert.equal(pick([a], {}, new Set()), a);
});
