import WebSocket from "ws";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { setTimeout as wait } from "node:timers/promises";
import { docker } from "./worker.js";

test(
  "sandbox handles chat, failover, corrections, checks, attachments and FIFO",
  { skip: !process.env.AW_SANDBOX_TEST, timeout: 90000 },
  async (t) => {
    const dir = mkdtempSync(tmpdir() + "/aw-");
    const start = () =>
      spawn(process.execPath, ["server.js"], {
        env: {
          ...process.env,
          AW_USER: "test-owner",
          GITHUB_TOKEN: "synthetic-panel-value",
          PORT: "4399",
          AW_DATA: dir,
          AW_PASSWORD: "test",
          AW_MASTER_KEY: "ef".repeat(32),
        },
      });
    let proc = start();
    proc.stderr.pipe(process.stderr);
    t.after(() => {
      proc.kill();
      rmSync(dir, { recursive: true, force: true });
    });
    await once(proc.stdout, "data");
    let cookie = "",
      project;
    async function api(op, b = {}) {
      const res = await fetch("http://127.0.0.1:4399/api", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ op, project, ...b }),
      });
      if (op === "login") cookie = res.headers.get("set-cookie").split(";")[0];
      const data = await res.json();
      assert.equal(res.status, 200, data.error);
      return data;
    }
    await api("login", { username: "test-owner", password: "test" });
    const { revision } = await api("state");
    assert.deepEqual(await api("state", { revision }), { revision });
    const created = await api("project", { name: "Test", withState: true });
    project = created.id;
    assert.equal(created.state.projects[0].id, project);
    assert.ok(created.state.revision > revision);
    assert.equal(created.state.githubEnvAvailable, true);
    assert.ok(!JSON.stringify(created.state).includes("synthetic-panel-value"));
    const box = "aw-" + project;
    t.after(async () => {
      await docker(["rm", "-f", box]);
      await docker(["volume", "rm", box]);
    });
    await docker([
      "exec",
      box,
      "sh",
      "-ec",
      "git init -q && git init -q nested && git -c user.name=test -c user.email=test@example.org commit -q --allow-empty -m initial",
    ]);
    assert.deepEqual(await api("repos"), [".", "nested"]);
    const url = "ws://127.0.0.1:4399/terminal?project=" + project + "&folder=";
    const origin = "http://127.0.0.1:4399";
    const options = { origin, headers: { cookie } };
    for (const [folder, params] of [
      ["nested", { origin }],
      ["nested", { ...options, origin: "https://other.invalid" }],
      ["../", options],
    ]) {
      const ws = new WebSocket(url + folder, params);
      const [error] = await once(ws, "error");
      assert.match(error.message, /403/);
    }
    const session = new WebSocket(url + "nested", options);
    let output = "";
    session.on("message", (chunk) => (output += chunk));
    await once(session, "open");
    session.send("[30,88]");
    session.send(JSON.stringify("pwd; stty size; cd ..; sleep 60\r"));
    await until(() => output.includes("/work/nested\r\n30 88"));
    await wait(100);
    session.send(JSON.stringify("\x03"));
    await wait(100);
    session.send(JSON.stringify("pwd; echo $((123 + 456))\r"));
    await until(() => output.includes("/work\r\n579"));
    const closed = once(session, "close");
    await api("logout");
    await closed;
    await api("login", { username: "test-owner", password: "test" });
    let outages = 0,
      seen = false,
      reviews = 0;
    const models = [],
      efforts = [];
    const mock = createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      if (req.url === "/v1/models") {
        return res.end(
          JSON.stringify({ data: [{ id: "fast" }, { id: "precise" }] }),
        );
      }
      const { messages, tools, model, reasoning_effort } = JSON.parse(
        Buffer.concat(chunks),
      );
      efforts.push(reasoning_effort);
      models.push(model);
      if (req.url === "/review") {
        assert.equal(tools, undefined);
        assert.match(messages[1].content, /checked.txt/);
        assert.match(messages[1].content, /attachment/);
        reviews++;
        return res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    reviews === 1
                      ? "REVISE: Verify edge cases"
                      : "APPROVE: Verified",
                },
              },
            ],
          }),
        );
      }
      res.setHeader("x-ratelimit-remaining-requests", "17");
      res.setHeader("x-ratelimit-limit-requests", "100");
      if (req.url === "/limited") {
        res.writeHead(429);
        return res.end();
      }
      const prompt = messages[1].content;
      if (prompt.includes("Task: OUTAGE")) {
        assert.equal(model, "precise");
        assert.equal(reasoning_effort, "high");
        if (!outages++) {
          res.writeHead(503);
          return res.end();
        }
        assert.match(prompt, /Resuming/);
        return res.end(
          JSON.stringify({
            choices: [{ message: { content: "DONE: recovered" } }],
          }),
        );
      }
      if (prompt.includes("Task: WAIT") && !prompt.includes("CORRECTED")) {
        seen = true;
        return;
      }
      const message =
        messages.at(-1).role === "tool"
          ? { content: "DONE: ok" }
          : {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: "one",
                  type: "function",
                  function: {
                    name: "shell",
                    arguments: JSON.stringify({
                      command: prompt.includes("REVIEW_JOB")
                        ? "cp input.txt checked.txt"
                        : "cp input.txt output.txt",
                    }),
                  },
                },
              ],
            };
      res.end(JSON.stringify({ choices: [{ message }] }));
    });
    await new Promise((ok) => mock.listen(0, "127.0.0.1", ok));
    t.after(() => {
      mock.closeAllConnections();
      mock.close();
    });
    for (const name of ["limited", "available"])
      await api("agent", {
        name,
        type: "api",
        model: "test",
        url: "http://127.0.0.1:" + mock.address().port + "/" + name,
      });
    const data = Buffer.from("attachment").toString("base64");
    await api("upload", { name: "input.txt", data });
    assert.ok((await api("files")).some((f) => f.name === "input.txt"));
    assert.ok((await api("screen")).startsWith("iVBOR"));
    const status = await api("git", { repo: "." });
    assert.equal(status.history[0][3], "initial");
    assert.ok(status.changes.some((f) => f.name === "input.txt"));
    assert.match(
      await api("diff", { repo: ".", file: "input.txt" }),
      /\+attachment/,
    );
    await api("settings", { test: "test -f output.txt" });
    await api("task", { text: "WAIT" });
    await api("task", { text: "SECOND" });
    async function until(fn) {
      for (let i = 0; i < 100; i++) {
        const s = await api("state");
        if (fn(s)) return s;
        await wait(250);
      }
      throw Error(JSON.stringify(await api("state")));
    }
    const s = await until(() => seen);
    assert.ok(s.agents[0].until > Date.now());
    const [first, second] = s.projects[0].jobs;
    assert.equal(second.status, "queued");
    const { tail } = await api("state", {
      revision: s.revision,
      watch: first.id,
    });
    assert.ok(tail.rows.some((r) => r.title.includes("available")));
    assert.equal(first.activity, undefined);
    seen = false;
    proc.kill();
    await once(proc, "exit");
    proc = start();
    proc.stderr.pipe(process.stderr);
    await once(proc.stdout, "data");
    const afterRestart = await until(() => seen);
    const [resumed, next] = afterRestart.projects[0].jobs;
    assert.equal(resumed.id, first.id);
    assert.equal(resumed.status, "running");
    assert.equal(resumed.attempts - resumed.interruptions, 1);
    assert.equal(resumed.notices.at(-1).type, "restart");
    assert.equal(next.status, "queued");
    const running = {
      job: first.id,
      status: "running",
      version: resumed.version,
    };
    await assert.rejects(api("deleteTask", running));
    await assert.rejects(api("effort", { ...running, effort: "invalid" }));
    seen = false;
    await api("effort", { ...running, effort: "high" });
    const changedLevel = await until(() => seen);
    assert.equal(changedLevel.projects[0].jobs[0].usedEffort, "high");
    assert.equal(efforts.at(-1), "high");
    await assert.rejects(api("effort", { ...running, effort: "low" }));
    const queued = { job: next.id, status: "queued", version: 0 };
    await assert.rejects(api("editTask", { ...queued, text: "   " }));
    await api("editTask", { ...queued, text: "SECOND EDIT" });
    await assert.rejects(api("deleteTask", queued));
    await api("task", { text: "REMOVE" });
    const remove = (await api("state")).projects[0].jobs.at(-1);
    await api("task", { thread: remove.id, text: "FOLLOW" });
    const follow = (await api("state")).projects[0].jobs.at(-1);
    await api("deleteTask", { ...queued, job: remove.id });
    const remaining = (await api("state")).projects[0].jobs;
    assert.equal(remaining.at(-1).thread, undefined);
    assert.equal(remaining[1].text, "SECOND EDIT");
    assert.equal(remaining[1].id, second.id);
    await api("cancel", { job: follow.id });
    await api("deleteTask", { ...queued, job: follow.id, status: "cancelled" });
    assert.equal((await api("state")).projects[0].jobs.length, 2);
    await api("agent", {
      type: "api",
      name: "parallel",
      model: "test",
      url: "http://127.0.0.1:" + mock.address().port + "/parallel",
    });
    const parallel = (await api("state")).agents.at(-1).id;
    await api("routing", { order: [s.agents[1].id, parallel], exact: true });
    await docker([
      "exec",
      box,
      "sh",
      "-ec",
      "mkdir cache; echo 'Signature: 8a477f597d28d172789f06886806bc55' > cache/CACHEDIR.TAG; touch cache/big .hidden",
    ]);
    const copy = await api("parallel", {
      omitCaches: true,
      text: "COPY",
      agent: parallel,
    });
    let removed = false;
    t.after(async () => {
      if (removed) return;
      await docker(["rm", "-f", "aw-" + copy.id]).catch(() => {});
      await docker(["volume", "rm", "aw-" + copy.id]).catch(() => {});
    });
    await api("manage", { project: copy.id, name: "Renamed", priority: 1 });
    const both = await until((s) => s.projects[0].jobs[0]?.status === "done");
    assert.equal(both.projects[0].id, copy.id);
    assert.equal(both.projects[0].parent, project);
    assert.equal(both.projects[1].priority, 1);
    assert.equal(both.projects[0].jobs[0].id, copy.thread);
    await docker([
      "exec",
      "aw-" + copy.id,
      "sh",
      "-ec",
      "test -e .hidden && test ! -e cache",
    ]);
    await docker(["exec", box, "test", "-e", "cache/big"]);
    await assert.rejects(
      api("task", { thread: copy.thread, text: "wrong workspace" }),
    );
    await api("task", {
      project: copy.id,
      thread: copy.thread,
      text: "COPY AGAIN",
      agent: parallel,
    });
    const continued = await until(
      (x) => x.projects[0].jobs[1]?.status === "done",
    );
    assert.equal(continued.projects[0].jobs[1].thread, copy.thread);
    await api("pauseProject", { agent: parallel, paused: true });
    assert.ok(
      (await api("state")).projects.every((x) => x.paused.includes(parallel)),
    );
    await api("pauseProject", { agent: parallel, paused: false });
    assert.equal(both.projects[1].jobs[0].status, "running");
    assert.equal(
      (await api("file", { project: copy.id, name: "./output.txt" })).trim(),
      data,
    );
    assert.ok(!(await api("files")).some((f) => f.name === "output.txt"));
    await assert.rejects(
      api("deleteProject", { project: copy.id, confirm: "wrong" }),
    );
    await api("deleteProject", { project: copy.id, confirm: "Renamed" });
    removed = true;
    await api("pauseProject", { agent: s.agents[1].id, paused: true });
    await until(
      (s) =>
        s.projects[0].jobs[0].worker === parallel &&
        s.projects[0].jobs[0].status === "running",
    );
    await api("pauseProject", { agent: s.agents[1].id, paused: false });
    await assert.rejects(api("budget", { agent: parallel, cap: 0 }));
    const settings = { agent: parallel, model: "test" };
    await assert.rejects(
      api("configure", { ...settings, caps: { "requests:0": 101 } }),
    );
    await assert.rejects(
      api("configure", { ...settings, caps: { "other:0": 70 } }),
    );
    await api("configure", { ...settings, caps: { "requests:0": 80 } });
    const switched = await until(
      (x) =>
        x.projects[0].jobs[0].worker === s.agents[1].id &&
        x.projects[0].jobs[0].status === "running",
    );
    assert.ok(switched.agents.find((a) => a.id === parallel).capped);
    assert.equal(
      switched.agents.find((a) => a.id === parallel).quota.windows[0].cap,
      80,
    );
    assert.ok(
      switched.projects[0].jobs[0].notices.some((n) => n.type === "budget"),
    );
    await api("configure", { ...settings, caps: { "requests:0": 100 } });
    await api("routing", { order: null });
    await api("correct", { job: first.id, text: "CORRECTED" });
    await until((s) => s.projects[0].jobs.every((j) => j.status === "done"));
    const history = await api("activity", {
      watch: first.id,
      from: tail.rows.length,
    });
    assert.equal(history.tail.from, tail.rows.length);
    assert.ok(
      history.tail.rows.some(
        (r) => r.kind === "command" && r.body.includes("cp input.txt"),
      ),
    );
    assert.ok(history.tail.rows.some((r) => r.title === "Проверка пройдена"));
    assert.equal((await api("file", { name: "./output.txt" })).trim(), data);
    const base = "http://127.0.0.1:" + mock.address().port;
    await api("agent", {
      type: "api",
      name: "writer",
      model: "fast",
      url: base + "/v1/chat/completions",
      key: "test-secret",
    });
    await api("agent", {
      type: "api",
      name: "review",
      model: "judge",
      url: base + "/review",
    });
    const { agents } = await api("state");
    const writer = agents.find((a) => a.name === "writer").id,
      reviewer = agents.find((a) => a.name === "review").id;
    assert.deepEqual((await api("catalog", { agent: writer })).models, [
      "fast",
      "precise",
    ]);
    await api("settings", { reviewer, test: "test -f checked.txt" });
    await api("configure", {
      agent: reviewer,
      model: "judge",
      effort: "medium",
    });
    await api("task", {
      text: "REVIEW_JOB",
      agent: writer,
      model: "precise",
      effort: "high",
    });
    const result = await until(
      (s) => s.projects[0].jobs.at(-1).status === "done",
    );
    assert.equal(reviews, 2);
    assert.equal(
      result.agents.find((a) => a.id === writer).quota.windows[0].remaining,
      17,
    );
    assert.equal(result.agents.find((a) => a.id === writer).model, "fast");
    assert.equal(result.projects[0].jobs.at(-1).usedEffort, "high");
    assert.deepEqual(efforts.slice(-6), [
      "high",
      "high",
      "medium",
      "high",
      "high",
      "medium",
    ]);
    assert.deepEqual(models.slice(-6), [
      "precise",
      "precise",
      "judge",
      "precise",
      "precise",
      "judge",
    ]);
    assert.match(result.projects[0].jobs.at(-1).verdict, /^APPROVE:/);
    assert.ok(!JSON.stringify(result).includes("test-secret"));
    await api("settings", { reviewer, test: "touch unexpected.txt" });
    await api("task", { text: "REVIEW_JOB_2", agent: writer });
    const changed = await until(
      (s) => s.projects[0].jobs.at(-1).status === "failed",
    );
    assert.match(changed.projects[0].jobs.at(-1).answer, /Файлы изменились/);
    assert.equal(reviews, 2);
    await api("settings", { reviewer: "", test: "" });
    await api("task", {
      text: "OUTAGE",
      agent: writer,
      model: "precise",
      effort: "high",
    });
    const waiting = await until((s) => s.projects[0].jobs.at(-1).retryAt);
    const job = waiting.projects[0].jobs.at(-1);
    assert.equal(job.status, "queued");
    assert.ok(job.retryAt > Date.now());
    const recovered = await until(
      (s) => s.projects[0].jobs.at(-1).status === "done",
    );
    const final = recovered.projects[0].jobs.at(-1);
    assert.equal(final.id, job.id);
    assert.equal(final.answer, "recovered");
    assert.equal(final.retryAt, undefined);
    assert.equal(outages, 2);
    const signals = await api("signals", { after: 0 });
    assert.ok(
      signals.events.some((e) => e.task === job.id && e.status === "done"),
    );
    assert.deepEqual((await api("signals", { after: signals.now })).events, []);
  },
);

test(
  "one CLI profile works across two isolated projects without leaving auth behind",
  { skip: !process.env.AW_SANDBOX_TEST, timeout: 60000 },
  async (t) => {
    const { provision, cliRun } = await import("./worker.js");
    const githubState = { projects: [] };
    const { connectGithub, inheritGithub } = await import("./github.js");
    const cli = { type: "codex", auth: { tokens: { access_token: "sample" } } };
    for (let i = 0; i < 2; i++) {
      const p = { box: "aw-profile-" + process.pid + "-" + i };
      await provision(p);
      t.after(async () => {
        await docker(["rm", "-f", p.box]);
        await docker(["volume", "rm", p.box]);
      });
      const home = (
        await cliRun(cli, p, [
          "sh",
          "-ec",
          `test ! -e local-file; touch local-file; test "$(jq -r .tokens.access_token "$HOME/.codex/auth.json")" = sample; echo "$HOME"`,
        ])
      ).trim();
      const lines = [];
      await cliRun(
        cli,
        p,
        ["sh", "-ec", "printf 'a\\nb\\n'; cat"],
        "test",
        undefined,
        (line) => lines.push(line),
      );
      assert.deepEqual(lines, ["a\n", "b\n", "test"]);
      githubState.projects.push(p);
      if (i === 0) {
        const before = process.env.GITHUB_TOKEN;
        t.after(() => {
          if (before === undefined) delete process.env.GITHUB_TOKEN;
          else process.env.GITHUB_TOKEN = before;
        });
        process.env.GITHUB_TOKEN = "fixture-only";
        t.mock.method(globalThis, "fetch", async () =>
          Response.json({ login: "test-user" }),
        );
        await connectGithub(githubState, { source: "env" });
      } else {
        await inheritGithub(p, githubState.githubProfile);
      }
      assert.equal(p.githubLogin, "test-user");
      assert.ok(!JSON.stringify(p).includes("fixture-only"));
      await docker([
        "exec",
        p.box,
        "sh",
        "-ec",
        `
          test "$(stat -c %a /dev/shm/aw-gh/hosts.yml)" = 600
          test "$(gh auth token --hostname github.com)" = fixture-only
          printf 'url=https://github.com/test/repo.git\\n\\n' | GIT_TERMINAL_PROMPT=0 git credential fill | grep -q '^password=fixture-only$'
        `,
      ]);
      assert.match(home, /^\/dev\/shm\//);
      await docker(["exec", p.box, "test", "!", "-e", home]);
    }
  },
);

test(
  "prewarmed sign-in forwards PTY output and keeps credentials private",
  { skip: !process.env.AW_SANDBOX_TEST, timeout: 30000 },
  async (t) => {
    const { isolated } = await import("./worker.js");
    const { terminals, prepareLogin } = await import("./terminal.js");
    const before = isolated.length;
    t.after(() => {
      isolated.length = before;
    });
    isolated.push(
      "sh",
      "-ec",
      `
    mkdir /work/bin
    cat > /work/bin/codex <<'STUB'
#!/bin/sh
echo READY
read x
test "$x" = "PROBE" || exit 1
mkdir -p "$HOME/.codex"
echo '{"tokens":{"access_token":"fake-only"}}' > "$HOME/.codex/auth.json"
STUB
    chmod +x /work/bin/codex
    export PATH="/work/bin:/usr/bin:/bin"
    exec "$@"`,
      "sh",
    );
    let saved;
    const server = createServer();
    terminals(
      server,
      () => 1,
      () => ({ type: "codex" }),
      (_, auth) => (saved = auth.tokens.access_token),
    );
    server.listen(0, "127.0.0.1");
    t.after(() => server.close());
    await once(server, "listening");
    prepareLogin();
    const ws = new WebSocket(
      "ws://127.0.0.1:" + server.address().port + "/terminal?agent=demo",
    );
    t.after(() => ws.terminate());
    let all = "",
      sent = false;
    ws.on("message", (chunk) => {
      all += chunk;
      if (!sent && all.includes("READY")) {
        sent = true;
        ws.send(JSON.stringify("PROBE\r"));
      }
    });
    const [code] = await once(ws, "close");
    assert.equal(code, 1000);
    assert.equal(saved, "fake-only");
    assert.doesNotMatch(all, /fake-only|AW_AUTH/);
  },
);
