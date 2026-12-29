import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { scryptSync } from "node:crypto";
import { connect } from "node:http2";
import { storage } from "./storage.js";
import WebSocket from "ws";

test(
  "HTTPS shares a connection across reads and still accepts HTTP/1 terminal upgrades",
  { timeout: 15000 },
  async (t) => {
    const dir = mkdtempSync(tmpdir() + "/aw-tls-");
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-keyout",
        dir + "/privkey.pem",
        "-out",
        dir + "/fullchain.pem",
      ],
      { stdio: "ignore" },
    );
    const ca = readFileSync(dir + "/fullchain.pem");
    const account = {
      username: "owner",
      salt: "sample",
      digest: scryptSync("test", "sample", 32).toString("hex"),
    };
    writeFileSync(dir + "/account", JSON.stringify(account));
    const origin = "https://localhost:4398";
    let client, proc;
    const key = "ef".repeat(32);
    async function start() {
      proc = spawn(process.execPath, ["server.js"], {
        env: {
          ...process.env,
          PORT: "4398",
          AW_ORIGIN: origin,
          AW_DATA: dir,
          AW_MASTER_KEY: key,
          AW_ACCOUNT_FILE: dir + "/account",
          AW_TLS_DIR: dir,
        },
      });

      proc.stderr.pipe(process.stderr);
      await once(proc.stdout, "data");
      client = connect(origin, { ca, family: 4 });
    }
    async function stop() {
      client.close();
      await once(client, "close");
      proc.kill();
      await once(proc, "exit");
    }
    await start();
    t.after(() => proc.kill());
    t.after(() => client.destroy());
    let cookie = "";
    async function send(b) {
      const req = client.request({
        ":method": "POST",
        ":path": "/api",
        "content-type": "application/json",
        origin,
        cookie,
      });
      req.end(JSON.stringify(b));
      const [headers] = await once(req, "response");
      if (headers["set-cookie"]) {
        const value = headers["set-cookie"][0];
        assert.match(
          value,
          /^__Host-aw=.*; HttpOnly; SameSite=Strict; Path=\/; Secure$/,
        );
        assert.ok(
          value.includes("Max-Age=" + (b.op === "logout" ? 0 : 2592000) + ";"),
        );
        cookie = value.split(";")[0];
      }
      let body = "";
      for await (const chunk of req) body += chunk;
      return [headers[":status"], JSON.parse(body)];
    }
    assert.equal((await send({ op: "state" }))[0], 401);
    const login = {
      op: "login",
      username: "owner",
      password: "test",
      withState: true,
    };
    const [status, { state }] = await send(login);
    assert.equal(status, 200);
    assert.deepEqual(await send({ op: "state", revision: state.revision }), [
      200,
      { revision: state.revision },
    ]);
    const ws = new WebSocket("wss://localhost:4398/terminal?project=missing", {
      ca,
      origin,
      family: 4,
      headers: { cookie },
    });
    const [error] = await once(ws, "error");
    assert.match(error.message, /403/);
    assert.equal((await send({ op: "state" }))[0], 200);
    assert.ok(!("sessions" in state));
    const [pushStatus, push] = await send({ op: "push" });
    assert.equal(pushStatus, 200);
    assert.ok(push.publicKey);
    assert.equal(push.enabled, false);
    const subscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/testing",
      keys: {
        auth: Buffer.alloc(16, 1).toString("base64url"),
        p256dh: push.publicKey,
      },
    };
    for (const endpoint of [
      "https://localhost/",
      "https://fcm.googleapis.com.evil.example/",
      "http://fcm.googleapis.com/",
    ]) {
      assert.equal(
        (
          await send({
            op: "push",
            subscription: { ...subscription, endpoint },
          })
        )[0],
        400,
      );
    }
    assert.equal((await send({ op: "push", subscription }))[1].enabled, true);
    assert.ok(
      !JSON.stringify(await send({ op: "state" })).includes(
        "fcm.googleapis.com",
      ),
    );
    const first = cookie;
    await stop();
    await start();
    assert.equal((await send({ op: "state" }))[0], 200);
    assert.equal((await send({ op: "push" }))[1].enabled, true);
    cookie = "";
    await send(login);
    assert.equal((await send({ op: "push" }))[1].enabled, false);
    const second = cookie;
    assert.notEqual(first, second);
    await send({ op: "push", subscription });
    await send({ op: "logout" });
    cookie = first;
    assert.equal((await send({ op: "state" }))[0], 200);
    await stop();
    const db = storage(dir, key);
    assert.deepEqual(db.state.subscriptions, {});
    assert.ok(!JSON.stringify(db.state).includes(first.split("=")[1]));
    assert.equal(Object.keys(db.state.sessions).length, 1);
    db.state.sessions[Object.keys(db.state.sessions)[0]] = Date.now() - 1;
    db.save();
    db.close();
    await start();
    cookie = second;
    assert.equal((await send({ op: "state" }))[0], 401);
    cookie = first;
    assert.equal((await send({ op: "state" }))[0], 401);
    await send(login);
    await stop();
    account.digest = scryptSync("changed", account.salt, 32).toString("hex");
    writeFileSync(dir + "/account", JSON.stringify(account));
    await start();
    assert.equal((await send({ op: "state" }))[0], 401);
  },
);
