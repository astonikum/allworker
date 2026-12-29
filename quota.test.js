import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { storage } from "./storage.js";

test(
  "queued quota handoff survives restart and four 429s with the same task and session",
  { timeout: 30000 },
  async (t) => {
    const dir = mkdtempSync(tmpdir() + "/aw-quota-");
    const calls = [];
    const provider = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      calls.push({ id: req.url, at: Date.now(), ...JSON.parse(body) });
      if (calls.length <= 4) {
        res.writeHead(429, {
          "retry-after":
            req.url === "/a" ? "60" : calls.length === 2 ? "4" : "1",
        });
        return res.end();
      }
      res.end(
        JSON.stringify({ choices: [{ message: { content: "DONE: ready" } }] }),
      );
    });
    let proc;
    t.after(() => {
      proc?.kill();
      provider.close();
      rmSync(dir, { recursive: true, force: true });
    });
    provider.listen(0, "127.0.0.1");
    await once(provider, "listening");
    const key = "fa".repeat(32);
    const db = storage(dir, key);
    db.state.agents = ["a", "b"].map((id) => ({
      id,
      name: id,
      type: "api",
      enabled: true,
      model: "demo",
      until: 0,
      last: 0,
      url: "http://127.0.0.1:" + provider.address().port + "/" + id,
    }));
    db.state.projects = [
      {
        id: "p",
        rules: "rule42",
        jobs: [
          {
            id: "j",
            status: "queued",
            attempts: 0,
            target: "a",
            text: "goal42",
            model: "demo",
            effort: "high",
            events: [
              "Корректировка · fix42",
              ...Array.from(
                { length: 4 },
                (_, i) => "Корректировка · правка " + i + "й".repeat(3500),
              ),
              "Корректировка · последняя",
            ],
            notes: "x".repeat(7000) + "\nUser correction: fix42",
            answer: "",
            activity: [
              { kind: "message", title: "Сообщение", body: "progress42" },
              { kind: "output", title: "Вывод", body: "junk42" },
            ],
          },
        ],
      },
    ];
    db.save();
    db.close();
    async function start() {
      proc = spawn(process.execPath, ["server.js"], {
        env: {
          ...process.env,
          PORT: "4397",
          AW_DATA: dir,
          AW_PASSWORD: "test",
          AW_MASTER_KEY: key,
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      await once(proc.stdout, "data");
    }
    let cookie = "";
    async function api(op) {
      const res = await fetch("http://127.0.0.1:4397/api", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ op, password: "test" }),
      });
      assert.equal(res.status, 200);
      if (!cookie) cookie = res.headers.get("set-cookie").split(";")[0];
      return res.json();
    }
    async function until(done) {
      for (let i = 0; i < 120; i++) {
        const j = (await api("state")).projects[0].jobs[0];
        if (done(j)) return j;
        await sleep(100);
      }
      assert.fail("scheduler did not reach expected state");
    }
    await start();
    await api("login");
    const waiting = await until((j) => j.waitUntil && calls.length === 2);
    assert.ok(waiting.waitUntil > Date.now());
    proc.kill();
    await once(proc, "exit");
    await start();
    const j = await until((j) => j.status === "done");
    assert.equal(j.id, "j");
    assert.equal(j.target, "a");
    assert.equal(j.answer, "ready");
    assert.equal(j.attempts - j.interruptions, 1);
    assert.deepEqual(
      calls.map((c) => c.id),
      ["/a", "/b", "/b", "/b", "/b"],
    );
    assert.ok(calls[2].at >= waiting.waitUntil);
    assert.equal(j.notices.filter((n) => n.type === "switch").length, 1);
    assert.equal(j.notices.filter((n) => n.type === "resume").length, 3);
    for (const c of calls) {
      assert.equal(c.model, "demo");
      assert.equal(c.reasoning_effort, "high");
      assert.match(c.messages[1].content, /rule42.*progress42.*goal42.*fix42/s);
      assert.doesNotMatch(c.messages[1].content, /junk42/);
      assert.ok(c.messages[1].content.endsWith(j.events.join("\n")));
      assert.equal(c.messages[1].content.split("fix42").length, 2);
    }
  },
);
