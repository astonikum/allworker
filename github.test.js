import { test } from "node:test";
import assert from "node:assert/strict";
import { accountFor, connectGithub } from "./github.js";
import { scrub } from "./activity.js";

test("GitHub verifies identity without requiring classic OAuth scopes", async () => {
  const request = async (url, opts) => {
    assert.equal(url, "https://api.github.com/user");
    assert.equal(opts.redirect, "error");
    assert.equal(opts.headers.Authorization, "Bearer github_pat_synthetic");
    return Response.json({
      login: "example-user",
      avatar_url: "https://avatars.githubusercontent.com/u/42?v=4",
    });
  };
  assert.deepEqual(await accountFor("github_pat_synthetic", request), {
    githubLogin: "example-user",
    githubAvatar: "https://avatars.githubusercontent.com/u/42?v=4",
  });
  await assert.rejects(accountFor("token\nvalue", request), /пробелов/);
});

test("GitHub distinguishes rejection, rate limiting, outage and network errors without echoing input", async () => {
  for (const [status, pattern] of [
    [401, /401/],
    [403, /403/],
    [429, /лимит/],
    [503, /503/],
    [0, /api.github.com/],
  ]) {
    await assert.rejects(
      accountFor("fake-credential", async () => {
        if (!status) throw Error("fake-credential");
        return new Response("fake-credential", { status });
      }),
      (e) => pattern.test(e.message) && !e.message.includes("fake-credential"),
    );
  }
});

test("unavailable server secret leaves existing project auth intact", async (t) => {
  const before = process.env.GITHUB_TOKEN;
  t.after(() => {
    if (before === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = before;
  });
  process.env.GITHUB_TOKEN = "synthetic-only";
  assert.equal(scrub("synthetic-only", {}, {}), "[скрыто]");
  delete process.env.GITHUB_TOKEN;
  const p = { githubKey: "original", github: true };
  await assert.rejects(
    connectGithub(p, { source: "env", key: "ignore" }),
    /недоступен/,
  );
  assert.deepEqual(p, { githubKey: "original", github: true });
});

test("a dropped connection is retried once and 401 is never retried", async () => {
  let calls = 0;
  const request = async () => {
    if (++calls === 1) throw Error("timeout");
    return new Response(null, { status: 401 });
  };
  await assert.rejects(accountFor("fixture", request), /401/);
  assert.equal(calls, 2);
  await assert.rejects(accountFor("fixture", request), /401/);
  assert.equal(calls, 3);
});
