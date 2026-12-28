// Only display public CLI events. Credentials, prompts and private reasoning
// must never be copied into the activity stream.
export function scrub(value, a, p) {
  let text = String(value ?? "").replace(
    /\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{10,}/g,
    "[скрыто]",
  );
  const tokens = a.auth?.tokens || a.auth?.claudeAiOauth || {};
  for (const secret of [
    a.key,
    p?.githubKey,
    process.env.GITHUB_TOKEN?.trim(),
    a.auth?.OPENAI_API_KEY,
    tokens.access_token,
    tokens.id_token,
    tokens.refresh_token,
    tokens.accessToken,
    tokens.refreshToken,
  ])
    if (typeof secret === "string" && secret.length)
      text = text.replaceAll(secret, "[скрыто]");
  return text
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/gi,
      "[скрыто]",
    )
    .replace(/(\b(?:bearer|basic)\s+)[^\s"']+/gi, "$1[скрыто]")
    .replace(
      /((?:token|password|passwd|secret|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi,
      "$1[скрыто]",
    );
}

export function usage(log, u) {
  if (!u) return;
  const input = u.input_tokens ?? u.prompt_tokens;
  const output = u.output_tokens ?? u.completion_tokens;
  if (input != null && output != null)
    log(
      "Токены · " + input + " входящих · " + output + " исходящих",
      "",
      "usage",
    );
}

export function cliEvents(type, log, structured = false) {
  let answer = "",
    error = "",
    done = false;
  function line(raw) {
    let e;
    try {
      e = JSON.parse(raw);
    } catch {
      return;
    }
    if (!e?.type) return;
    if (type === "claude") {
      if (e.type === "system" && e.subtype === "init" && e.model)
        log("Модель · " + e.model);
      if (e.type === "result") usage(log, e.usage);
      if (
        !["assistant", "user"].includes(e.type) ||
        !Array.isArray(e.message?.content)
      )
        return;
      for (const block of e.message.content) {
        if (block.type === "text" && e.type === "assistant")
          log("Сообщение", block.text, "message");
        if (block.type === "tool_use")
          log(
            block.name,
            block.input?.command || JSON.stringify(block.input, null, 2),
            "command",
          );
        if (block.type === "tool_result")
          log(
            block.is_error ? "Ошибка" : "Результат",
            typeof block.content === "string"
              ? block.content
              : block.content?.map((b) => b.text).join("\n"),
            block.is_error ? "error" : "output",
          );
      }
      return;
    }
    if (e.type === "turn.started") log("Начало работы");
    if (e.type === "turn.completed") {
      done = true;
      usage(log, e.usage);
    }
    if (e.type === "error" || e.type === "turn.failed") {
      error = e.error?.message || e.message || "Ошибка Codex";
      log("Ошибка", error, "error");
    }
    const it = e.item;
    if (!it || !e.type.startsWith("item.")) return;
    const finished = e.type === "item.completed";
    switch (it.type) {
      case "command_execution":
        if (e.type === "item.started") log("Команда", it.command, "command");
        if (finished)
          log(
            "Завершено · код " + (it.exit_code ?? it.status),
            it.aggregated_output,
            it.exit_code === 0 ? "output" : "error",
          );
        break;
      case "agent_message":
        if (finished && it.text) {
          answer = it.text;
          if (structured) {
            let result;
            try {
              result = JSON.parse(it.text);
            } catch {
              // Progress messages are plain text.
            }
            if (
              ["DONE", "CONTINUE", "QUESTION"].includes(result?.status) &&
              typeof result.answer === "string" &&
              result.answer.trim()
            ) {
              answer = result.status + ": " + result.answer;
              break;
            }
          }
          if (!/^(DONE|CONTINUE|QUESTION|APPROVE|REVISE):/i.test(answer))
            log("Сообщение", answer, "message");
        }
        break;
      case "file_change":
        if (finished)
          log(
            it.status === "failed" ? "Ошибка записи" : "Изменения файлов",
            it.changes
              .map(
                (c) =>
                  (({ add: "+", update: "~", delete: "−" })[c.kind] || c.kind) +
                  " " +
                  c.path,
              )
              .join("\n"),
            "file",
          );
        break;
      case "todo_list":
        log(
          "План",
          it.items.map((t) => (t.completed ? "✓ " : "○ ") + t.text).join("\n"),
          "plan",
        );
        break;
      case "web_search":
        if (finished) log("Поиск", it.query, "search");
        break;
      case "mcp_tool_call":
        log(
          it.server + " · " + it.tool,
          JSON.stringify(
            finished
              ? it.error || it.result?.content?.map((c) => c.text)
              : it.arguments,
            null,
            2,
          ),
          finished ? "output" : "command",
        );
        break;
      case "collab_tool_call":
        log("Агенты · " + it.tool, it.status);
        break;
      case "error":
        log("Ошибка", it.message, "error");
    }
  }
  return {
    line,
    result() {
      if (!done || !answer)
        throw Error(error || "Codex не вернул итоговый ответ");
      if (structured && !/^(DONE|CONTINUE|QUESTION):\s*\S/.test(answer))
        throw Error("Codex не указал статус задачи. Проверьте ход работы.");
      return answer;
    },
    get error() {
      return error;
    },
  };
}

export function clipBody(body, size) {
  const half = size < 2000000 ? 32000 : 512;
  if (body.length <= half * 2) return body;
  return (
    body.slice(0, half) + "\n… часть вывода пропущена …\n" + body.slice(-half)
  );
}
