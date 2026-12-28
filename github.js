import { readFileSync } from "node:fs";
import { run } from "./worker.js";

const setup = readFileSync("github.py", "utf8");

export async function accountFor(token, request = fetch) {
  if (typeof token !== "string" || !/^[\x21-\x7e]{1,1024}$/.test(token))
    throw Error("Введите токен GitHub без пробелов и переносов строк");
  let response;
  for (const ms of [4000, 8000]) {
    try {
      response = await request("https://api.github.com/user", {
        headers: {
          Authorization: "Bearer " + token,
          "User-Agent": "Allworker",
          Accept: "application/vnd.github+json",
        },
        redirect: "error",
        signal: AbortSignal.timeout(ms),
      });
      break;
    } catch {
      // Retry transport failures only. A GitHub response is authoritative.
    }
  }
  if (!response)
    throw Error("Сервер не смог связаться с api.github.com. Повторите позже.");
  if (response.status === 401)
    throw Error(
      "GitHub отклонил токен (401). Проверьте его значение и срок действия.",
    );
  if (
    response.status === 429 ||
    (response.status === 403 &&
      response.headers.get("x-ratelimit-remaining") === "0")
  )
    throw Error("Исчерпан лимит запросов GitHub. Повторите позже.");
  if (response.status === 403)
    throw Error(
      "GitHub запретил доступ к профилю (403). Проверьте тип токена и ограничения организации.",
    );
  if (!response.ok) throw Error("GitHub API · HTTP " + response.status);
  const user = await response.json().catch(() => null);
  if (!/^[a-zA-Z0-9-]{1,39}$/.test(user?.login || "") || user.login === token)
    throw Error("GitHub не вернул имя пользователя");
  return user.login;
}

export async function connectGithub(p, b) {
  const githubEnv = b.source === "env";
  const githubKey = githubEnv
    ? undefined
    : typeof b.key === "string"
      ? b.key.trim()
      : "";
  const login = await github({ ...p, githubKey, githubEnv });
  Object.assign(p, { github: true, githubLogin: login, githubEnv, githubKey });
}
export async function github(p) {
  const key = p.githubEnv ? process.env.GITHUB_TOKEN?.trim() : p.githubKey;
  if (p.githubEnv && !key) throw Error("GITHUB_TOKEN недоступен на сервере");
  const login = await accountFor(key);
  try {
    await run(
      p,
      ["timeout", "15", "python3", "-I", "-c", setup],
      JSON.stringify({ login, key }),
    );
  } catch (e) {
    if (e.message.trim() === "setup-git")
      throw Error("Токен принят. Не удалось настроить Git в контейнере.");
    if (e.message.trim() === "config")
      throw Error("Токен принят. Нет доступа к временной папке GitHub.");
    throw Error(
      "Токен принят. Проверьте, запущен ли контейнер проекта и установлен ли gh.",
    );
  }
  return login;
}
