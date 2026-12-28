import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { scryptSync } from "node:crypto";
import { connect } from "node:http2";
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
    const proc = spawn(process.execPath, ["server.js"], {
      env: {
        ...process.env,
        PORT: "4398",
        AW_ORIGIN: origin,
        AW_DATA: dir,
        AW_MASTER_KEY: "ef".repeat(32),
        AW_ACCOUNT_FILE: dir + "/account",
        AW_TLS_DIR: dir,
      },
    });
    t.after(() => proc.kill());
    proc.stderr.pipe(process.stderr);
    await once(proc.stdout, "data");
    const client = connect(origin, { ca, family: 4 });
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
      if (headers["set-cookie"])
        cookie = headers["set-cookie"][0].split(";")[0];
      let body = "";
      for await (const chunk of req) body += chunk;
      return [headers[":status"], JSON.parse(body)];
    }
    assert.equal((await send({ op: "state" }))[0], 401);
    const [status, { state }] = await send({
      op: "login",
      username: "owner",
      password: "test",
      withState: true,
    });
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
    client.close();
    await once(client, "close");
  },
);
