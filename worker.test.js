import test from "node:test";
import assert from "node:assert/strict";
import {
  pick,
  route,
  capUntil,
  projectOrder,
  context,
  execute,
  settings,
  modelArgs,
  retryDelay,
} from "./worker.js";
import { createServer } from "node:http";
test("auto excludes busy, paused and limited providers and falls back only for a quota pause", () => {
  const agents = ["a", "b", "c", "d"].map((id, i) => ({
    id,
    enabled: i !== 2,
    last: i,
    until: i === 0 ? 100 : 0,
  }));
  const busy = new Set(["b"]);
  assert.equal(pick(agents, {}, busy, 50).id, "d");
  assert.equal(pick(agents, { target: "a" }, busy, 50).id, "d");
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
  assert.deepEqual(modelArgs(model, effort), [
    "--model",
    "demo",
    "--effort",
    "low",
  ]);
  assert.deepEqual(modelArgs("opus", "max"), [
    "--model",
    "opus",
    "--effort",
    "max",
  ]);
  assert.deepEqual(modelArgs(undefined, ""), []);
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
test("transient faults back off, respect provider delays and eventually stop", () => {
  const err = Error("API HTTP 503");
  assert.equal(retryDelay(err, 0), 15000);
  assert.equal(retryDelay(err, 1), 60000);
  assert.equal(retryDelay(err, 6), 0);
  err.delay = 120;
  assert.equal(retryDelay(err, 0), 120000);
  for (const reason of [
    "API HTTP 401",
    "Файлы изменились",
    "permission denied",
    "invalid model",
    "API HTTP 404",
  ])
    assert.equal(retryDelay(Error(reason), 0), 0);
  for (const reason of [
    "The exec runtime was replaced",
    "CLI недоступен. Проверьте контейнер.",
    "Истекло время выполнения CLI",
    "fetch failed",
    "stream disconnected",
  ])
    assert.ok(retryDelay(Error(reason), 0));
});
test("continuations inherit interrupted goals and progress, excluding raw command output", () => {
  const activity = [
    { kind: "message", body: "edited component" },
    { kind: "output", body: "raw output" },
  ];
  const prev = {
    status: "failed",
    text: "original goal",
    events: ["Корректировка · correct"],
    activity,
  };
  const task = {
    text: "continue",
    notes: "new request",
    activity: [{ kind: "file", body: "+ updated.js" }, { kind: "step" }],
  };
  const prompt = context({ jobs: [prev, task] }, task);
  assert.match(
    prompt,
    /original goal.*correct.*edited component.*updated.js.*new request/s,
  );
  assert.doesNotMatch(prompt, /raw output/);
});

test("quota fallback prefers the same model and level, never the reviewer", () => {
  const agents = ["primary", "other", "same", "match", "review"].map(
    (id, i) => ({
      id,
      type: "codex",
      enabled: true,
      auth: {},
      last: i,
      until: i === 0 ? 100 : 0,
      defaultModel: "basic",
      models: i === 1 ? ["basic"] : ["basic", "astra"],
      efforts: {
        astra: { levels: i === 2 ? ["high"] : ["high", "persistent"] },
      },
    }),
  );
  const job = {
    target: "primary",
    reviewer: "review",
    model: "astra",
    effort: "persistent",
  };
  const busy = new Set();
  const choice = route(agents, job, busy, 10);
  assert.equal(choice.agent.id, "match");
  const project = { order: ["other", "same", "match", "review"] };
  assert.equal(route(agents, job, busy, 10, project).agent.id, "other");
  project.exact = true;
  assert.equal(route(agents, job, busy, 10, project).agent.id, "match");
  project.paused = ["match"];
  assert.equal(route(agents, job, busy, 10, project).blocked, "incompatible");
  assert.equal(
    route(agents, job, busy, 100, { paused: ["primary"] }).agent.id,
    "match",
  );
  assert.equal(
    route(agents, job, busy, 100, { order: ["other"], paused: ["other"] })
      .blocked,
    "paused",
  );
  assert.deepEqual(choice.config, { model: "astra", effort: "persistent" });
  busy.add("match");
  assert.deepEqual(route(agents, job, busy, 10).config, {
    model: "astra",
    effort: "",
  });
  busy.add("same");
  assert.deepEqual(route(agents, job, busy, 10).config, {
    model: "basic",
    effort: "",
  });
  busy.add("other");
  assert.equal(route(agents, job, busy, 10).waitUntil, 100);
  busy.add("primary");
  assert.equal(pick(agents, job, new Set(["primary"]), 100), undefined);
  assert.equal(pick(agents, job, new Set(), 100).id, "primary");
  agents[4].until = 200;
  assert.equal(
    route(
      agents,
      { ...job, candidate: "draft", author: "match" },
      new Set(),
      100,
    ).waitUntil,
    200,
  );
});
test("per-agent budget keeps the longest depleted window and releases on reset", () => {
  const agent = {
    id: "a",
    enabled: true,
    type: "codex",
    auth: {},
    cap: 80,
    quota: {
      windows: [
        { unit: "codex", used: 80, reset: 20 },
        { unit: "codex", used: 91, reset: 40 },
      ],
    },
  };
  assert.equal(capUntil(agent, 10), 40);
  assert.equal(route([agent], {}, new Set(), 25).waitUntil, 40);
  assert.equal(route([agent], {}, new Set(), 40).agent, agent);
  assert.equal(capUntil({ ...agent, cap: 100 }, 10), 0);
  assert.equal(
    capUntil({
      type: "api",
      cap: 80,
      quota: { windows: [{ limit: 50, remaining: 10 }] },
    }),
    Infinity,
  );
  const projects = [{ priority: -1 }, {}, { priority: 1 }, { priority: 0 }];
  assert.deepEqual(projectOrder(projects), [
    projects[2],
    projects[1],
    projects[3],
    projects[0],
  ]);
});
test("window caps follow unit and duration across updates", () => {
  const windows = [
    { unit: "codex", minutes: 300, used: 74, reset: 20 },
    { unit: "codex", minutes: 10080, used: 92, reset: 60 },
    { unit: "extra", minutes: 300, used: 50, reset: 70 },
  ];
  const a = {
    type: "codex",
    quota: { windows },
    caps: { "codex:300": 70, "codex:10080": 95, "extra:300": 80 },
  };
  assert.equal(capUntil(a, 10), 20);
  windows.reverse();
  assert.equal(capUntil(a, 20), 0);
  a.caps["codex:10080"] = 90;
  assert.equal(capUntil(a, 10), 60);
  a.caps["extra:300"] = 50;
  assert.equal(capUntil(a, 10), 70);
});
test("a reply in an opened chat includes only its own earlier work", () => {
  const first = { id: "a", text: "goal", status: "done", answer: "result" };
  const more = {
    id: "b",
    thread: "a",
    text: "followup",
    status: "done",
    answer: "update",
  };
  const reply = { thread: "a", text: "continue", notes: "" };
  const prompt = context(
    {
      jobs: [
        first,
        { ...first, id: "c", text: "other-thread-content" },
        more,
        reply,
      ],
    },
    reply,
  );
  assert.match(prompt, /goal.*result.*followup.*update/s);
  assert.doesNotMatch(prompt, /other-thread-content/);
});
