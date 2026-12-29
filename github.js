import { readFileSync } from "node:fs";
import { docker, isolated, run } from "./worker.js";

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
  const avatar =
    typeof user.avatar_url === "string" &&
    /^https:\/\/avatars\.githubusercontent\.com\/u\/\d+(?:\?[^#]*)?$/.test(
      user.avatar_url,
    )
      ? user.avatar_url
      : undefined;
  return { githubLogin: user.login, githubAvatar: avatar };
}

function credential(p) {
  const key = p.githubEnv ? process.env.GITHUB_TOKEN?.trim() : p.githubKey;
  if (p.githubEnv && !key) throw Error("GITHUB_TOKEN недоступен на сервере");
  return key;
}

export async function connectGithub(state, b) {
  const githubEnv = b.source === "env";
  const githubKey =
    !githubEnv && typeof b.key === "string" ? b.key.trim() : undefined;
  const profile = { githubEnv, githubKey };
  Object.assign(profile, await accountFor(credential(profile)));
  state.githubProfile = profile;
  await Promise.all(state.projects.map((p) => inheritGithub(p, profile)));
}

export async function inheritGithub(p, profile) {
  if (!profile) return;
  // Persist the token only once, in the owner's encrypted profile.
  Object.defineProperty(p, "githubKey", {
    value: profile.githubKey,
    configurable: true,
    enumerable: false,
  });
  Object.assign(p, {
    github: true,
    githubLogin: profile.githubLogin,
    githubAvatar: profile.githubAvatar,
    githubEnv: profile.githubEnv,
  });
  p.githubError = "Подключаем GitHub";
  try {
    await github(p);
  } catch (e) {
    p.githubError = e.message;
  }
}

export async function github(p) {
  const key = credential(p);
  const login = p.githubLogin;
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
  delete p.githubError;
}

// Only the short user code leaves the panel. gh stores its profile in tmpfs.
export function deviceLogin() {
  const flow = { expires: Date.now() + 900000 };
  let output = "";
  docker(
    [
      ...isolated,
      "sh",
      "-ec",
      `
    export GH_CONFIG_DIR=/home/node/gh GH_BROWSER=true
    timeout 880 gh auth login -h github.com -p https --web </dev/null 2>&1
    printf '\nAW_TOKEN:'
    gh auth token --hostname github.com
  `,
    ],
    "",
    undefined,
    (chunk) => {
      output += chunk;
      flow.code ??= output.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}\b/)?.[0];
    },
  )
    .then(() => {
      const key = output.split("\nAW_TOKEN:")[1]?.trim();
      if (!key) throw Error();
      flow.key = key;
    })
    .catch(() => {
      flow.failed = true;
    });
  return flow;
}
