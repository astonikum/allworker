import test from "node:test";
import assert from "node:assert/strict";
import { cliEvents, scrub, clipBody } from "./activity.js";

test("Codex exposes progress before completion and keeps the final answer separate", () => {
  const events = [];
  const stream = cliEvents("codex", (...args) => events.push(args));
  const emit = (item, type = "item.completed") =>
    stream.line(JSON.stringify({ type, item }));
  emit({ type: "command_execution", command: "pwd" }, "item.started");
  assert.deepEqual(events, [["Команда", "pwd", "command"]]);
  emit({ type: "command_execution", aggregated_output: "/work", exit_code: 0 });
  emit({ type: "file_change", changes: [{ path: "a.js", kind: "add" }] });
  emit({ type: "reasoning", text: "private" });
  emit({ type: "agent_message", text: "Проверяю" });
  emit({ type: "agent_message", text: "DONE: ready" });
  assert.throws(() => stream.result());
  stream.line(
    '{"type":"turn.completed","usage":{"input_tokens":123,"output_tokens":5}}',
  );
  assert.equal(stream.result(), "DONE: ready");
  assert.deepEqual(
    events.map((x) => x[2]),
    ["command", "output", "file", "message", "usage"],
  );
  assert.doesNotMatch(JSON.stringify(events), /private|DONE:/);
  assert.match(JSON.stringify(events), /a\.js/);
});
test("Claude tools expose only public text; known credentials and auth headers are masked", () => {
  const events = [];
  const stream = cliEvents("claude", (...args) => events.push(args));
  stream.line(
    JSON.stringify({
      type: "assistant",
      message: {
        content: [
          { type: "thinking", thinking: "private" },
          { type: "tool_use", name: "Bash", input: { command: "pwd" } },
        ],
      },
    }),
  );
  stream.line(
    JSON.stringify({
      type: "user",
      message: { content: [{ type: "tool_result", content: "/work" }] },
    }),
  );
  assert.deepEqual(events, [
    ["Bash", "pwd", "command"],
    ["Результат", "/work", "output"],
  ]);
  const body = scrub(
    'secret-value test-gh\nAuthorization: Bearer abc.xyz\n{"access_token":"abcde"}\nKEY=sk-long-secret-value\npassword=mysecret',
    { auth: { tokens: { access_token: "secret-value" } } },
    { githubKey: "test-gh" },
  );
  assert.doesNotMatch(body, /secret-value|test-gh|abc|mysecret|sk-long/);
});
test("structured Codex replies keep protocol status out of the visible answer", () => {
  for (const status of ["DONE", "CONTINUE", "QUESTION"]) {
    const rows = [];
    const stream = cliEvents("codex", (...args) => rows.push(args), true);
    const emit = (text) =>
      stream.line(
        JSON.stringify({
          type: "item.completed",
          item: { type: "agent_message", text },
        }),
      );
    emit("Progress");
    emit(JSON.stringify({ status, answer: "/work" }));
    assert.throws(() => stream.result());
    stream.line('{"type":"turn.completed"}');
    assert.equal(stream.result(), status + ": /work");
    assert.deepEqual(rows, [["Сообщение", "Progress", "message"]]);
  }
});

test("long runs keep recent diagnostics after crossing two million characters", () => {
  assert.equal(clipBody("error 101", 2100000), "error 101");
  const text = "start" + "x".repeat(9000) + "end";
  assert.equal(clipBody(text, 0), text);
  const clipped = clipBody(text, 2100000);
  assert.match(clipped, /^start.*пропущена.*end$/s);
  assert.ok(clipped.length < 1100);
});
