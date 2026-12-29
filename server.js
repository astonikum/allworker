import { github, connectGithub, inheritGithub, deviceLogin } from "./github.js";
import { scrub, clipBody } from "./activity.js";
import { snapshot, review, fingerprint } from "./review.js";
import { discover, effortsFor, checkEffort } from "./providers.js";
import { terminals, prepareLogin } from "./terminal.js";
import { icons } from "lucide";
import http from "node:http";
import {
  generateVAPIDKeys,
  generateRequestDetails,
  sendNotification,
} from "web-push";
import { gzipSync } from "node:zlib";
import http2 from "node:http2";
import { storage } from "./storage.js";
import {
  createHash,
  randomUUID,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { readFileSync } from "node:fs";
import {
  docker,
  run,
  provision,
  copyWorkspace,
  projectOrder,
  capUntil,
  hasCaps,
  windowKey,
  windowCap,
  route,
  execute,
  settings,
  retryDelay,
  ready,
  cliRun,
} from "./worker.js";
process.umask(0o077);
const dir = process.env.AW_DATA || "data";
const { state, save: persist } = storage(dir);
let revision = Date.now();
function save() {
  persist();
  revision++;
}
const { projects, agents } = state;
const rootId = (p) => p.parent || p.id;
const workspaces = (p) => projects.filter((x) => rootId(x) === rootId(p));
function configureGroup(p, fields) {
  for (const x of workspaces(p)) Object.assign(x, fields);
}

const active = new Map(),
  copying = new Set(),
  resetting = new Set();
const account = process.env.AW_ACCOUNT_FILE
  ? JSON.parse(readFileSync(process.env.AW_ACCOUNT_FILE, "utf8"))
  : null;
const password = process.env.AW_PASSWORD || randomBytes(24).toString("hex");
const username = account?.username || process.env.AW_USER || "";
const salt = account?.salt || (state.passwordSalt ??= randomUUID());
const digest = account
  ? Buffer.from(account.digest, "hex")
  : scryptSync(password, salt, 32);
if (account && (!username || digest.length !== 32 || !account.salt))
  throw Error("Некорректная запись владельца");
const failures = new Map();
const hash = (value) => createHash("sha256").update(value).digest("hex");
const owner = hash(
  JSON.stringify([username, digest.toString("hex"), process.env.AW_ORIGIN]),
);
if (state.owner !== owner) {
  state.owner = owner;
  state.sessions = {};
  delete state.subscriptions;
}
const sessions = state.sessions;
const subscriptions = (state.subscriptions ??= {});
const vapidDetails = {
  subject: process.env.AW_ORIGIN || "https://github.com/astonikum/allworker",
  ...(state.vapid ??= generateVAPIDKeys()),
};
function notify(p, j) {
  const title = {
    done: "Задача завершена",
    failed: "Ошибка задачи",
    question: "Нужен ответ",
  }[j.status];
  if (!title) return;
  j.signalAt = Date.now();
  const payload = JSON.stringify({
    title,
    project: p.name,
    task: j.thread || j.id,
  });
  for (const [id, subscription] of Object.entries(subscriptions)) {
    if (!(sessions[id] > Date.now())) continue;
    sendNotification(subscription, payload, {
      vapidDetails,
      timeout: 10000,
      TTL: 3600,
    }).catch((e) => {
      if (
        [404, 410].includes(e.statusCode) &&
        subscriptions[id] === subscription
      ) {
        delete subscriptions[id];
        persist();
      } else
        console.error("Ошибка доставки уведомления", e.statusCode || "network");
    });
  }
}
const lifetime = 30 * 86400;
const cookie = process.env.AW_ORIGIN ? "__Host-aw=" : "aw=";
function session(req) {
  const token = req.headers.cookie
    ?.split(/;\s*/)
    .find((s) => s.startsWith(cookie));
  if (!token) return;
  const id = hash(token.slice(cookie.length));
  if (sessions[id] > Date.now()) return id;
}
function setCookie(res, token) {
  res.setHeader(
    "Set-Cookie",
    cookie +
      token +
      "; Max-Age=" +
      (token ? lifetime : 0) +
      "; HttpOnly; SameSite=Strict; Path=/" +
      (process.env.AW_ORIGIN ? "; Secure" : ""),
  );
}
let githubFlow,
  connectingGithub = false;
function revoke(id) {
  if (githubFlow?.session === id) githubFlow = undefined;
  delete sessions[id];
  delete subscriptions[id];
  disconnect(id);
}
setInterval(() => {
  if (githubFlow?.expires <= Date.now()) githubFlow = undefined;
  for (const [ip, entry] of failures)
    if (entry.until <= Date.now()) failures.delete(ip);
  for (const [id, expires] of Object.entries(sessions))
    if (expires <= Date.now()) revoke(id);
}, 60000).unref();
const port = Number(process.env.PORT || 4310);
const check = (ok, message = "Некорректный запрос") => {
  if (!ok) throw Error(message);
};
const str = (v, max = 100) => {
  check(
    typeof v === "string" && v.trim() && v.length <= max && !v.includes("\0"),
  );
  return v.trim();
};

const stamp = () => Date.now();
function notice(j, type, fields) {
  (j.notices ??= []).push({ at: stamp(), type, ...fields });
}
const linked = projects.filter((p) => p.githubKey || p.githubEnv);
if (
  !state.githubProfile &&
  linked.length &&
  linked.every(
    (p) =>
      p.githubKey === linked[0].githubKey &&
      p.githubEnv === linked[0].githubEnv,
  )
) {
  const { githubKey, githubEnv, githubLogin } = linked[0];
  state.githubProfile = { githubKey, githubEnv, githubLogin };
}
if (state.githubProfile) {
  await Promise.all(projects.map((p) => inheritGithub(p, state.githubProfile)));
}
for (const p of projects)
  for (const j of p.jobs)
    if (j.status === "queued" && j.answer === "Лимит провайдера") {
      j.quotaWait = true;
      j.answer = "";
      notice(j, "limit", {
        at: j.activity?.at(-1)?.at || stamp(),
        name: agents.find((a) => a.id === j.worker)?.name || j.agent,
      });
    } else if (j.status === "running") {
      void recover(p, j);
    }
save();
async function recover(p, j) {
  // A CLI can outlive the panel. Stop the old writer before requeueing.
  try {
    await reset(p, j);
  } catch {
    return; // reset persisted the failure
  }
  if (!j.candidate) {
    j.preferred = j.author;
    j.interruptions = (j.interruptions || 0) + 1;
  }
  j.status = "queued";
  j.restarted = true;
  save();
}
const refreshing = new Map();
function refreshCodex(a) {
  if (refreshing.has(a)) return refreshing.get(a);
  const { auth, until } = a;
  const snapshot = { ...a };
  const request = discover(snapshot, cliRun)
    .then((models) => {
      if (a.auth !== auth) return;
      if (a.until !== until) snapshot.until = Math.max(a.until, snapshot.until);
      a.auth = snapshot.auth;
      a.quota = snapshot.quota;
      a.quotaError = snapshot.quotaError;
      a.until = snapshot.until;
      if (models.length) {
        a.models = models;
        a.defaultModel = snapshot.defaultModel;
        a.efforts = snapshot.efforts;
      }
    })
    .catch(() => {
      if (a.auth === auth) a.quotaError = true;
    })
    .finally(() => {
      refreshing.delete(a);
      save();
      if (!a.quotaError && capUntil(a))
        suspendWorker(a, "budget").catch(() => {});
    });
  refreshing.set(a, request);
  return request;
}
async function pollQuotas() {
  for (const a of agents) {
    if (a.type === "codex" && ready(a)) await refreshCodex(a);
  }
  setTimeout(
    pollQuotas,
    agents.some((a) => hasCaps(a) && a.type === "codex") ? 30000 : 120000,
  ).unref();
}
void pollQuotas();
async function work(p, j, a, config) {
  const ctrl = new AbortController();
  active.set(p.id, ctrl);
  const reviewing = Boolean(j.candidate);
  const previous = !reviewing && (j.author || j.target);
  const { model, effort } = config;
  if (previous && previous !== a.id) {
    const from = agents.find((x) => x.id === previous);
    notice(j, "switch", {
      from: from?.name || j.agent,
      name: a.name,
      model,
      effort,
      limited: Boolean(j.quotaWait || from?.until > stamp()),
    });
  } else if (j.quotaWait || j.retryAt || j.restarted) {
    notice(j, j.restarted ? "restart" : "resume", {
      name: a.name,
      model,
      effort,
      limited: Boolean(j.quotaWait),
    });
  }
  delete j.restarted;
  delete j.quotaWait;
  delete j.waitUntil;
  delete j.blocked;
  delete j.retryAt;
  j.status = "running";
  j.version = (j.version || 0) + 1;
  j.answer = "";
  if (!reviewing) {
    // Keep the first automatic selection as the goal across fallback attempts.
    if (!j.target && !j.model) {
      j.model = model;
      j.effort = effort;
    }
    j.author = a.id;
    j.agent = a.name;
    j.usedModel = model;
    j.usedEffort = effort;
  }
  a.last = stamp();
  if (!reviewing) j.attempts++;
  const activity = (j.activity ??= j.events.map((title) => ({ title })));
  let size = activity.reduce(
    (n, row) => n + row.title.length + (row.body?.length || 0),
    0,
  );
  let checkpoint,
    lastQuota = a.quota;
  const log = (title, body = "", kind = "step") => {
    if (ctrl.signal.aborted) return;
    if (lastQuota !== a.quota) {
      lastQuota = a.quota;
      revision++;
    }
    title = scrub(title, a, p).slice(0, 512);
    body = clipBody(scrub(body, a, p), size);
    activity.push({ at: stamp(), kind, title, body });
    size += title.length + body.length;
    // Stream from memory, checkpoint bursts together without invalidating the entire UI.
    checkpoint ??= setTimeout(() => {
      checkpoint = undefined;
      persist();
    }, 2000);
  };
  log(
    (reviewing ? "Ревью · " : "") +
      a.name +
      " · " +
      (model || "по умолчанию") +
      (effort ? " · " + effort : "") +
      " · попытка " +
      j.attempts,
  );
  save();
  try {
    if (reviewing) {
      const verdict = scrub(
        await review(a, p, j, ctrl.signal, log, j.baseline),
        a,
        p,
      );
      if (ctrl.signal.aborted) return;
      j.verdict = verdict;
      log(a.name + " · " + verdict);
      if (verdict.startsWith("APPROVE:")) {
        j.answer = j.candidate;
        j.status = "done";
      } else {
        j.notes += "\nIndependent review: " + verdict.slice(0, 4000);
        j.answer = verdict;
        j.status =
          j.attempts - (j.interruptions || 0) < 4 ? "queued" : "failed";
        j.preferred = j.author;
      }
      delete j.candidate;
      return;
    }
    if (j.reviewer && !j.baseline) {
      const [before] = await snapshot(p, ctrl.signal);
      if (ctrl.signal.aborted) return;
      j.baseline = before;
      save();
    }
    if (p.githubKey || p.githubEnv) {
      try {
        if (p.githubError) throw Error();
        await run(p, ["test", "-s", "/dev/shm/aw-gh/hosts.yml"]);
      } catch {
        await github(p);
      }
      if (ctrl.signal.aborted) return;
    }
    let result = scrub(
      await execute(a, p, j, ctrl.signal, log, undefined, config),
      a,
      p,
    );
    if (ctrl.signal.aborted) return;
    if (/^QUESTION:/i.test(result)) {
      j.status = "question";
      j.answer = result.slice(9);
      return;
    }
    if (!/^(CONTINUE|DONE):/i.test(result))
      result = "CONTINUE: Verify completion and use required format. " + result;
    if (!/^CONTINUE:/i.test(result) && j.reviewer) {
      const [manifest] = await snapshot(p, ctrl.signal);
      if (ctrl.signal.aborted) return;
      j.fingerprint = fingerprint(manifest);
    }
    if (!/^CONTINUE:/i.test(result) && p.test) {
      log("Проверка", p.test, "command");
      try {
        const output = await run(
          p,
          ["timeout", "120", "bash", "-lc", "exec 2>&1\n" + p.test],
          undefined,
          ctrl.signal,
        );
        log("Проверка пройдена", output, "output");
      } catch (e) {
        if (ctrl.signal.aborted) return;
        result = "CONTINUE: Check failed: " + e.message;
        notice(j, "problem", { name: a.name, reason: "Проверка не пройдена" });
        log("Проверка не пройдена", e.output || e.message, "error");
      }
    }
    if (ctrl.signal.aborted) return;
    if (/^CONTINUE:/i.test(result)) {
      log("Требуется продолжение", result.slice(9).trim(), "message");
      j.notes += "\n" + result;
      j.answer = result;
      j.status = j.attempts - (j.interruptions || 0) < 4 ? "queued" : "failed";
    } else {
      const answer = result.replace(/^DONE:\s*/i, "");
      check(answer, "Пустой результат задачи");
      if (j.reviewer) {
        j.candidate = answer;
        j.status = "queued";
        log("Ожидает независимого ревью");
      } else {
        j.answer = answer;
        j.status = "done";
      }
    }
  } catch (e) {
    if (ctrl.signal.aborted) return;
    if (e.message === "Agent budget reached") {
      notice(j, "budget", { name: a.name });
      if (!reviewing) j.interruptions = (j.interruptions || 0) + 1;
      j.status = "queued";
      j.quotaWait = true;
    } else if (
      /\b429\b|rate.limit|usage.limit|quota exceeded|out of extra usage/i.test(
        e.message,
      )
    ) {
      const reset = Math.max(
        0,
        ...(a.quota?.windows || [])
          .filter(
            (w) =>
              (w.used >= 100 || w.remaining === 0 || w.status === "rejected") &&
              (a.type !== "codex" || w.unit === "codex") &&
              w.reset > stamp(),
          )
          .map((w) => w.reset),
      );
      const retry = stamp() + e.delay * 1000;
      a.until = Math.max(
        reset,
        e.delay > 0 && Number.isFinite(new Date(retry).getTime())
          ? retry
          : reset || stamp() + 300000,
      );
      log(a.name + " · лимит до " + new Date(a.until).toISOString());
      notice(j, "limit", { name: a.name });
      j.quotaWait = true;
      if (!reviewing) j.interruptions = (j.interruptions || 0) + 1;
      j.status = "queued";
    } else {
      const delay = retryDelay(e, j.failures || 0);
      const error = scrub(e.message, a, p);
      log("Ошибка", error, "error");
      notice(j, "problem", { name: a.name, reason: error.slice(0, 240) });
      j.answer = error;
      if (delay) {
        j.failures = (j.failures || 0) + 1;
        if (!reviewing) {
          j.interruptions = (j.interruptions || 0) + 1;
          j.preferred = a.id;
        }
        j.retryAt = stamp() + delay;
        j.status = "queued";
        log("Повтор через " + delay / 1000 + " с");
      } else j.status = "failed";
    }
  } finally {
    clearTimeout(checkpoint);
    if (["failed", "done", "cancelled"].includes(j.status)) {
      if (j.status === "done") delete j.baseline;
      delete j.candidate;
    }
    active.delete(p.id);
    if (a.type === "codex" && !ctrl.signal.aborted && !j.retryAt) {
      refreshCodex(a);
    }
    if (!ctrl.signal.aborted) notify(p, j);
    save();
  }
}
function tick() {
  const busy = new Set(
    projects.flatMap((p) =>
      p.jobs.filter((j) => j.status === "running").map((j) => j.worker),
    ),
  );
  for (const p of projectOrder(projects)) {
    if (active.has(p.id) || resetting.has(p.id)) continue;
    const j = p.jobs.find((j) => ["queued", "question"].includes(j.status));
    if (j?.status !== "queued" || j.retryAt > stamp()) continue;
    const {
      agent: a,
      config,
      waitUntil,
      blocked,
    } = route(agents, j, busy, stamp(), p);
    if (a) {
      delete j.preferred;
      busy.add(a.id);
      j.worker = a.id;
      void work(p, j, a, config);
    } else if (
      j.waitUntil !== (Number.isFinite(waitUntil) ? waitUntil : undefined) ||
      j.blocked !== blocked
    ) {
      j.waitUntil = Number.isFinite(waitUntil) ? waitUntil : undefined;
      j.blocked = blocked;
      j.quotaWait = blocked === "quota";
      save();
    }
  }
}
setInterval(tick, 1500);
async function suspendWorker(a, type, onlyProject) {
  for (const p of onlyProject ? [onlyProject] : projects) {
    const j = p.jobs.find((j) => j.worker === a.id && j.status === "running");
    if (!j || resetting.has(p.id)) continue;
    notice(j, type, { name: a.name });
    j.status = "queued";
    if (!j.candidate) j.interruptions = (j.interruptions || 0) + 1;
    if (type === "budget") j.quotaWait = true;
    await reset(p, j);
  }
}
async function reset(p, j) {
  resetting.add(p.id);
  active.get(p.id)?.abort();
  save();
  try {
    await docker(["restart", p.box]);
    if (p.githubKey || p.githubEnv) await github(p);
  } catch (e) {
    j.status = "failed";
    j.answer = e.message;
    notify(p, j);
    save();
    throw e;
  } finally {
    resetting.delete(p.id);
  }
}
function publicQuota(a) {
  if (a.quota)
    return {
      ...a.quota,
      windows: a.quota.windows.map((w) => ({
        ...w,
        key: windowKey(w),
        cap: windowCap(a, w),
      })),
    };
}
async function action(b) {
  if (b.op === "state" || b.op === "activity") {
    const job =
      b.watch &&
      projects
        .find((p) => p.id === b.project)
        ?.jobs.find((j) => j.id === b.watch);
    const from = Number.isSafeInteger(b.from) && b.from >= 0 ? b.from : 0;
    const tail =
      job?.activity?.length > from
        ? { job: job.id, from, rows: job.activity.slice(from) }
        : undefined;
    if (b.op === "activity") return { tail };
    return b.revision === revision
      ? { revision, tail }
      : {
          revision,
          githubLogin: state.githubProfile?.githubLogin,
          githubAvatar: state.githubProfile?.githubAvatar,
          githubEnvAvailable: Boolean(process.env.GITHUB_TOKEN?.trim()),
          tail,
          projects: projectOrder(projects).map(({ githubKey, jobs, ...p }) => ({
            ...p,
            legacyGithub: Boolean(p.github && !githubKey && !p.githubEnv),
            jobs: jobs.map(
              ({
                candidate,
                baseline,
                fingerprint,
                activity,
                notes,
                ...j
              }) => ({
                count: activity?.length,
                ...j,
                reviewing: Boolean(candidate),
              }),
            ),
          })),
          agents: agents.map(({ key, url, auth, ...a }) => ({
            connected: a.type === "api" || Boolean(auth),
            capped: Boolean(capUntil(a)),
            ...a,
            quota: publicQuota(a),
            hasKey: Boolean(key),
            efforts: effortsFor(a),
          })),
        };
  }
  if (b.op === "github") {
    check(!connectingGithub, "GitHub уже подключается");
    connectingGithub = true;
    try {
      await connectGithub(state, b);
      githubFlow = undefined;
      return;
    } finally {
      connectingGithub = false;
    }
  }
  if (b.op === "project") {
    const id = randomUUID();
    const p = {
      id,
      name: str(b.name, 60),
      box: "aw-" + id,
      rules: "",
      test: "",
      jobs: [],
    };
    await provision(p);
    projects.unshift(p);
    await inheritGithub(p, state.githubProfile);
    return { id };
  }
  if (b.op === "agent" || b.op === "previewModels") {
    check(["api", "codex", "claude"].includes(b.type));
    const a = {
      id: randomUUID(),
      name: b.op === "agent" ? str(b.name, 50) : "",
      type: b.type,
      model: b.model ? str(b.model, 160) : "",
      enabled: true,
      last: 0,
      until: 0,
    };
    if (a.type === "api") {
      const u = new URL(str(b.url, 1024));
      check(
        (a.model || b.op === "previewModels") &&
          !u.username &&
          !u.password &&
          !u.hash &&
          !u.search &&
          (u.protocol === "https:" ||
            (u.protocol === "http:" &&
              ["127.0.0.1", "localhost"].includes(u.hostname))),
        "Укажите модель и HTTPS или локальный HTTP",
      );
      a.url = u.href;
      a.key = b.key ? str(b.key, 4096) : "";
    }
    if (b.op === "previewModels") {
      check(a.type === "api");
      return { models: await discover(a, cliRun) };
    }
    if (a.type === "api" && Array.isArray(b.models))
      a.models = b.models
        .slice(0, 2000)
        .filter((x) => typeof x === "string" && x.length <= 160 && x.trim());
    if (a.type === "claude") a.models = ["sonnet", "opus", "haiku"];
    agents.push(a);
    return;
  }
  const a = agents.find((a) => a.id === b.agent);
  if (b.op === "configure") {
    check(a);
    const model = b.model ? str(b.model, 160) : "";
    check(a.type !== "api" || model, "Укажите модель");
    const effort = checkEffort(a, model, b.effort);
    check(
      (!b.key &&
        model === (a.model || "") &&
        (effort || "") === (a.effort || "")) ||
        !projects.some((p) =>
          p.jobs.some((j) => j.worker === a.id && j.status === "running"),
        ),
      "Во время работы можно менять только пороги расхода",
    );
    if (b.caps !== undefined) {
      const keys = new Set(a.quota?.windows.map(windowKey));
      check(
        b.caps &&
          typeof b.caps === "object" &&
          !Array.isArray(b.caps) &&
          Object.entries(b.caps).every(
            ([key, v]) =>
              keys.has(key) && Number.isInteger(v) && v >= 1 && v <= 100,
          ),
        "Проверьте окна квот и пороги от 1 до 100%",
      );
    }
    if (b.key && a.type === "api") {
      a.key = str(b.key, 4096);
      delete a.quota;
      delete a.models;
      a.until = 0;
    }
    a.model = model;
    a.effort = effort;
    if (b.caps && Object.keys(b.caps).length) {
      a.caps = { ...a.caps, ...b.caps };
      delete a.cap;
      if (!a.quotaError && capUntil(a)) await suspendWorker(a, "budget");
      if (a.type === "codex" && hasCaps(a) && ready(a)) await refreshCodex(a);
    }
    return;
  }
  if (b.op === "catalog") {
    check(a && ready(a), "Сначала подключите агента");
    if (a.type === "codex") {
      await refreshCodex(a);
      if (a.quotaError) throw Error("Не удалось обновить квоту Codex");
      return {
        models: a.models || [],
        quota: publicQuota(a),
        defaultModel: a.defaultModel,
        efforts: effortsFor(a),
        quotaError: false,
      };
    }
    const values = await discover(a, cliRun);
    a.models = [
      ...new Set(
        values.filter(
          (x) => typeof x === "string" && x.length <= 160 && x.trim(),
        ),
      ),
    ];
    return {
      models: a.models,
      quota: publicQuota(a),
      defaultModel: a.defaultModel,
      efforts: effortsFor(a),
    };
  }
  if (b.op === "budget") {
    const cap = Number(b.cap);
    check(
      a && Number.isInteger(cap) && cap >= 1 && cap <= 100,
      "Допустимо от 1 до 100%",
    );
    a.cap = cap;
    delete a.caps;
    if (a.type === "codex" && cap < 100) await refreshCodex(a);
    if (!a.quotaError && capUntil(a)) await suspendWorker(a, "budget");
    return;
  }
  if (b.op === "toggle") {
    check(a);
    check(
      !a.enabled ||
        !projects.some((p) =>
          p.jobs.some(
            (j) =>
              j.reviewer === a.id &&
              ["running", "queued", "question"].includes(j.status),
          ),
        ),
      "Агент назначен рецензентом незавершённых задач",
    );
    a.enabled = !a.enabled;
    if (!a.enabled) await suspendWorker(a, "pause");
    return;
  }
  const p = projects.find((p) => p.id === b.project);
  check(p);
  check(
    !resetting.has(p.id) ||
      ["repos", "git", "diff", "file", "files", "screen"].includes(b.op),
    "Дождитесь завершения операции",
  );
  if (b.op === "manage") {
    const name = str(b.name, 60),
      priority = Number(b.priority);
    check([-1, 0, 1].includes(priority));
    p.name = name;
    configureGroup(p, { priority });
    return;
  }
  if (b.op === "routing") {
    const order = b.order;
    check(
      order === null ||
        (Array.isArray(order) &&
          order.length &&
          new Set(order).size === order.length &&
          order.every(
            (id) => agents.some((a) => a.id === id) && id !== p.reviewer,
          )),
      "Выберите исполнителей без повторений",
    );
    configureGroup(p, { order, exact: b.exact === true });
    return;
  }
  if (b.op === "pauseProject") {
    check(a && typeof b.paused === "boolean");
    const paused = new Set(p.paused);
    if (b.paused === true) paused.add(a.id);
    else paused.delete(a.id);
    configureGroup(p, { paused: [...paused] });
    if (paused.has(a.id))
      for (const x of workspaces(p)) await suspendWorker(a, "pause", x);
    return;
  }
  if (b.op === "deleteProject") {
    check(
      !projects.some((x) => x.parent === p.id),
      "Сначала удалите параллельные копии в панели задач",
    );
    check(
      b.confirm === p.name && p.box === "aw-" + p.id,
      "Введите название проекта",
    );
    check(
      !copying.has(p.id) &&
        !active.has(p.id) &&
        !p.jobs.some((j) =>
          ["queued", "running", "question"].includes(j.status),
        ),
      "Сначала остановите задачи проекта и дождитесь завершения копирования",
    );
    resetting.add(p.id);
    try {
      await docker(["rm", "-f", p.box]);
      try {
        await docker(["volume", "rm", p.box]);
      } catch (e) {
        await provision(p);
        throw e;
      }
      projects.splice(projects.indexOf(p), 1);
    } finally {
      resetting.delete(p.id);
    }
    return;
  }
  if (b.op === "settings") {
    const rules = b.rules ? str(b.rules, 8000) : "",
      test = b.test ? str(b.test, 500) : "";
    check(
      workspaces(p).every(
        (x) => !active.has(x.id) && !x.jobs.some((j) => j.candidate),
      ),
      "Дождитесь завершения задачи или ревью",
    );
    check(
      !b.reviewer ||
        (agents.some((r) => r.id === b.reviewer && ready(r) && r.enabled) &&
          (!p.order || p.order.some((id) => id !== b.reviewer))),
      "Выберите активного рецензента",
    );
    configureGroup(p, { rules, test, reviewer: b.reviewer || "" });
    return;
  }
  if (b.op === "task" || b.op === "parallel") {
    check(!b.agent || (a?.enabled && ready(a)), "Подключите и включите агента");
    check(
      !a || (!p.paused?.includes(a.id) && (!p.order || p.order.includes(a.id))),
      "Агент недоступен в этом проекте",
    );
    check(!b.model || a, "Выберите исполнителя для этой модели");
    const model = b.model ? str(b.model, 160) : a?.model || a?.defaultModel;
    const effort = checkEffort(
      a,
      model,
      b.effort ?? (a && settings(a, { model }).effort),
    );
    if (p.reviewer) {
      check(
        a?.id !== p.reviewer &&
          agents.some((r) => r.id !== p.reviewer && ready(r) && r.enabled),
        "Рецензент и исполнитель должны быть разными агентами",
      );
      check(
        agents.some((r) => r.id === p.reviewer && ready(r) && r.enabled),
        "Рецензент отключён",
      );
    }
    const task = {
      id: randomUUID(),
      time: stamp(),
      text: str(b.text, 16000),
      target: a?.id,
      model,
      effort: a ? effort : undefined,
      reviewer: p.reviewer,
      status: "queued",
      notes: "",
      events: [],
      answer: "",
      attempts: 0,
    };
    if (b.op === "parallel") {
      const id = randomUUID();
      const copy = {
        id,
        box: "aw-" + id,
        name: b.name
          ? str(b.name, 60)
          : task.text.replace(/\s+/g, " ").slice(0, 60),
        parent: rootId(p),
        jobs: [task],
      };
      task.notes =
        "Independent parallel copy. Check files before work. Keep changes local unless explicitly instructed.";
      check(!copying.has(p.id), "Копирование уже идёт");
      copying.add(p.id);
      try {
        const image = (
          await docker([
            "inspect",
            "--type",
            "container",
            "--format",
            "{{.Image}}",
            p.box,
          ])
        ).trim();
        await provision(copy, image);
        await copyWorkspace(p, copy, b.omitCaches === true);
        const { rules, test, reviewer, order, paused, exact, priority } = p;
        Object.assign(copy, {
          rules,
          test,
          reviewer,
          order,
          paused,
          exact,
          priority,
        });
        projects.unshift(copy);
        await inheritGithub(copy, state.githubProfile);
        return { id, thread: task.id };
      } catch (e) {
        await docker(["rm", "-f", copy.box]).catch(() => {});
        await docker(["volume", "rm", copy.box]).catch(() => {});
        throw e;
      } finally {
        copying.delete(p.id);
      }
    }
    if (b.thread) {
      check(
        p.jobs.some((j) => j.id === b.thread && !j.thread),
        "Чат задачи не найден",
      );
      task.thread = b.thread;
    }
    p.jobs.push(task);
    return;
  }
  if (["repos", "git", "diff"].includes(b.op)) {
    const output = await run(
      p,
      ["timeout", "35", "python3", "-c", readFileSync("gitview.py", "utf8")],
      JSON.stringify(b),
    );
    return JSON.parse(output);
  }
  if (b.op === "screen")
    return run(p, [
      "bash",
      "-ec",
      `file=$(mktemp --suffix=.png); trap 'rm -f "$file"' EXIT; scrot -o "$file"; base64 -w0 "$file"`,
    ]);
  if (["files", "file", "upload"].includes(b.op)) {
    const name = b.name ?? ".";
    check(
      typeof name === "string" &&
        name.length <= 4096 &&
        !name.startsWith("/") &&
        !name.includes("\0") &&
        !name.split("/").includes(".."),
    );
    const data = b.op === "upload" ? str(b.data, 16000000) : undefined;
    const result = await run(
      p,
      ["python3", "-c", readFileSync("files.py", "utf8"), b.op, name],
      data,
    );
    return b.op === "files" ? JSON.parse(result) : result;
  }
  const j = p.jobs.find((x) => x.id === b.job);
  check(j, "Задача больше не существует");
  check(!resetting.has(p.id), "Контейнер перезапускается");
  if (b.op === "effort" || b.op === "editTask" || b.op === "deleteTask") {
    check(
      b.version === (j.version || 0) && b.status === j.status,
      "Задача изменилась. Откройте её заново.",
    );
    if (b.op === "effort") {
      const current = agents.find((x) => x.id === (j.author || j.target));
      check(
        current &&
          !j.candidate &&
          ["running", "queued", "question"].includes(j.status),
        "Исполнитель изменился",
      );
      const level = checkEffort(current, j.usedModel || j.model, str(b.effort));
      if (
        level === (j.effort ?? j.usedEffort) &&
        (j.status !== "running" || level === j.usedEffort)
      )
        return;
      j.effort = level;
      j.version = (j.version || 0) + 1;
      if (j.status === "running") {
        j.status = "queued";
        j.interruptions = (j.interruptions || 0) + 1;
        j.preferred = j.author;
        j.activity.push({
          kind: "step",
          at: stamp(),
          title: "Уровень рассуждений · " + level,
        });
        await reset(p, j);
      }
      return;
    }
    check(
      j.status === "queued" ||
        (b.op === "deleteTask" && j.status === "cancelled"),
      "Задача уже вышла из очереди",
    );
    if (b.op === "deleteTask") {
      p.jobs.splice(p.jobs.indexOf(j), 1);
      const replies = p.jobs.filter((x) => x.thread === j.id);
      if (replies.length) {
        delete replies[0].thread;
        for (const reply of replies.slice(1)) reply.thread = replies[0].id;
      }
      return;
    }
    const text = str(b.text, 16000);
    if (text === j.text) return;
    j.text = text;
    j.version = (j.version || 0) + 1;
    // A pending review only covers the previous request.
    delete j.candidate;
    delete j.fingerprint;
    delete j.verdict;
    return;
  }
  if (
    b.op === "correct" &&
    ["running", "question", "queued"].includes(j.status)
  ) {
    check(
      j ===
        p.jobs.find((x) =>
          ["running", "question", "queued"].includes(x.status),
        ),
      "Текущая задача изменилась",
    );
    const message = str(b.text, 4000);
    if (j.answer) j.notes += "\n" + j.answer;
    j.version = (j.version || 0) + 1;
    j.events.push("Корректировка · " + message);
    j.activity?.push({
      at: stamp(),
      title: "Корректировка",
      body: message,
      kind: "message",
    });
    const running = j.status === "running";
    if (running) j.preferred = j.author;
    delete j.candidate;
    delete j.verdict;
    delete j.retryAt;
    j.failures = j.interruptions = 0;
    j.status = "queued";
    j.attempts = 0;
    j.answer = "";
    if (running) await reset(p, j);
    return;
  }
  if (b.op === "retry" && j.status === "queued" && j.retryAt) {
    delete j.retryAt;
    return;
  }
  if (b.op === "retry" && ["failed", "cancelled"].includes(j.status)) {
    check(!active.has(p.id), "Контейнер занят");
    check(
      !j.reviewer || agents.some((r) => r.id === j.reviewer && r.enabled),
      "Включите рецензента для повтора",
    );
    await reset(p, j);
    delete j.candidate;
    delete j.verdict;
    delete j.retryAt;
    j.failures = j.interruptions = 0;
    j.status = "queued";
    j.attempts = 0;
    j.answer = "";
    return;
  }
  if (
    b.op === "cancel" &&
    ["queued", "running", "question"].includes(j.status)
  ) {
    const running = j.status === "running";
    j.activity?.push({ at: stamp(), title: "Остановлено пользователем" });
    delete j.retryAt;
    j.status = "cancelled";
    delete j.blocked;
    delete j.quotaWait;
    delete j.waitUntil;
    delete j.candidate;
    if (running) await reset(p, j);
    return;
  }
  throw Error("Обновите страницу");
}
const assets = {
  "/": "public/index.html",
  "/xterm.js": "node_modules/@xterm/xterm/lib/xterm.js",
  "/xterm.css": "node_modules/@xterm/xterm/css/xterm.css",
  "/fit.js": "node_modules/@xterm/addon-fit/lib/addon-fit.js",
  "/app.js": "public/app.js",
  "/logo.png": "public/logo.png",
  "/favicon.ico": "public/logo.png",
  "/sw.js": "public/sw.js",
  "/manifest.webmanifest": "public/manifest.webmanifest",
  "/style.css": "public/style.css",
};
for (const l of ["latin", "cyrillic"])
  assets["/" + l + ".woff2"] =
    "node_modules/@fontsource-variable/onest/files/onest-" +
    l +
    "-wght-normal.woff2";
// Only ship the Lucide glyphs referenced by name in the UI.
function clientScript(file) {
  const script = readFileSync(file, "utf8");
  const glyphs = {};
  for (const [, name] of script.matchAll(/"([a-z][a-z0-9-]*)"/g)) {
    const key = name.replace(/(?:^|-)([a-z0-9])/g, (_, c) => c.toUpperCase());
    if (!Object.hasOwn(icons, key)) continue;
    glyphs[name] = icons[key]
      .map(
        ([tag, attrs]) =>
          `<${tag} ${Object.entries(attrs)
            .map(([k, v]) => `${k}="${v}"`)
            .join(" ")}/>`,
      )
      .join("");
  }
  return Buffer.from(`const glyphs = ${JSON.stringify(glyphs)};\n${script}`);
}
function readAssets() {
  return new Map(
    Object.entries(assets).map(([url, file]) => {
      const data = url === "/app.js" ? clientScript(file) : readFileSync(file);
      const gzip = file.endsWith("woff2") ? null : gzipSync(data, { level: 4 });
      return [url, { data, gzip }];
    }),
  );
}
let staticFiles = readAssets();
process.on("SIGHUP", () => {
  try {
    staticFiles = readAssets();
  } catch {
    console.error(
      "Не удалось обновить интерфейс. Оставлена предыдущая версия.",
    );
  }
});
function origin(req) {
  const host = req.headers[":authority"] ?? req.headers.host;
  if (
    !process.env.AW_ORIGIN &&
    ["localhost:" + port, "127.0.0.1:" + port].includes(host)
  )
    return "http://" + host;
  if (process.env.AW_ORIGIN === "https://" + host) return process.env.AW_ORIGIN;
}
async function handle(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const site = origin(req);
    check(site && (!req.headers.origin || req.headers.origin === site));
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'self'; connect-src 'self' ${site.replace(/^http/, "ws")}; style-src 'self' 'unsafe-inline'; img-src 'self' blob: https://avatars.githubusercontent.com; media-src blob:; frame-ancestors 'none'; base-uri 'none'`,
    );
    if (Object.hasOwn(assets, req.url)) {
      const f = assets[req.url];
      res.setHeader(
        "Content-Type",
        {
          js: "text/javascript",
          png: "image/png",
          webmanifest: "application/manifest+json",
          html: "text/html",
          css: "text/css",
          woff2: "font/woff2",
        }[f.split(".").pop()],
      );
      const { data, gzip } = staticFiles.get(req.url);
      if (!f.startsWith("public/"))
        res.setHeader("Cache-Control", "public, max-age=86400");
      res.setHeader("Vary", "Accept-Encoding");
      if (gzip && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
        res.setHeader("Content-Encoding", "gzip");
        return res.end(gzip);
      }
      return res.end(data);
    }
    check(
      req.method === "POST" &&
        req.url === "/api" &&
        req.headers["content-type"] === "application/json",
    );
    const chunks = [];
    let n = 0;
    for await (const chunk of req) {
      check((n += chunk.length) < 17000000, "Файл слишком большой");
      chunks.push(chunk);
    }
    const b = JSON.parse(Buffer.concat(chunks));
    res.setHeader("Content-Type", "application/json");
    const id = session(req);
    if (b.op === "login") {
      const ip = req.socket.remoteAddress;
      const entry = failures.get(ip) || { count: 0, until: Date.now() + 60000 };
      if (entry.count >= 8 && entry.until > Date.now()) {
        res.statusCode = 429;
        return res.end(
          JSON.stringify({ error: "Повторите вход через минуту" }),
        );
      }
      if (
        !timingSafeEqual(scryptSync(str(b.password, 512), salt, 32), digest) ||
        (username && b.username !== username)
      ) {
        failures.set(
          ip,
          entry.until > Date.now()
            ? { ...entry, count: entry.count + 1 }
            : { count: 1, until: Date.now() + 60000 },
        );
        res.statusCode = 401;
        return res.end(JSON.stringify({ named: Boolean(username) }));
      }
      failures.delete(ip);
      if (id) revoke(id);
      const token = randomBytes(32).toString("base64url");
      sessions[hash(token)] = Date.now() + lifetime * 1000;
      persist();
      setCookie(res, token);
      return res.end(
        JSON.stringify(
          b.withState ? { state: await action({ op: "state" }) } : {},
        ),
      );
    }
    if (!id) {
      res.statusCode = 401;
      return res.end(JSON.stringify({ named: Boolean(username) }));
    }
    if (b.op === "logout") {
      revoke(id);
      persist();
      setCookie(res, "");
      return res.end("{}");
    }
    if (b.op === "githubDevice") {
      if (
        b.start &&
        (!githubFlow || githubFlow.failed || githubFlow.expires <= Date.now())
      ) {
        githubFlow = deviceLogin();
        githubFlow.session = id;
      }
      check(githubFlow?.session === id, "Откройте вход в GitHub повторно");
      check(
        !githubFlow.failed && githubFlow.expires > Date.now(),
        "Вход в GitHub не завершён. Повторите попытку.",
      );
      if (!githubFlow.key)
        return res.end(JSON.stringify({ code: githubFlow.code }));
      b.op = "github";
      b.source = "manual";
      b.key = githubFlow.key;
      githubFlow = undefined;
    }
    if (b.op === "signals") {
      const after = Number.isSafeInteger(b.after) ? b.after : Date.now();
      const events = projects.flatMap((p) =>
        p.jobs
          .filter(
            (j) =>
              j.signalAt > after &&
              ["done", "failed", "question"].includes(j.status),
          )
          .map((j) => ({
            task: j.thread || j.id,
            status: j.status,
            project: p.name,
            at: j.signalAt,
          })),
      );
      return res.end(JSON.stringify({ now: Date.now(), events }));
    }
    if (b.op === "push") {
      if (b.subscription === null) delete subscriptions[id];
      else if (b.subscription) {
        const { endpoint, keys } = b.subscription;
        const url = new URL(str(endpoint, 4096));
        check(
          url.protocol === "https:" &&
            !url.port &&
            !url.username &&
            !url.password &&
            [
              "fcm.googleapis.com",
              "updates.push.services.mozilla.com",
              "web.push.apple.com",
              "wns.windows.com",
            ].some(
              (host) =>
                url.hostname === host || url.hostname.endsWith("." + host),
            ),
          "Служба уведомлений не поддерживается",
        );
        const subscription = {
          endpoint: url.href,
          keys: { auth: str(keys.auth, 64), p256dh: str(keys.p256dh, 128) },
        };
        generateRequestDetails(subscription, "test", { vapidDetails });
        for (const key in subscriptions)
          if (subscriptions[key].endpoint === url.href)
            delete subscriptions[key];
        subscriptions[id] = subscription;
      }
      if (b.subscription !== undefined) persist();
      return res.end(
        JSON.stringify({
          publicKey: vapidDetails.publicKey,
          enabled: !!subscriptions[id],
        }),
      );
    }
    if (b.op === "prepareLogin") {
      if (agents.some((a) => a.type !== "api")) prepareLogin();
      return res.end("{}");
    }
    const value = await action(b);
    if (
      ![
        "state",
        "activity",
        "files",
        "file",
        "screen",
        "repos",
        "git",
        "diff",
      ].includes(b.op)
    )
      save();
    res.end(
      JSON.stringify(
        b.withState
          ? { ...value, state: await action({ op: "state" }) }
          : (value ?? {}),
      ),
    );
  } catch (e) {
    if (res.destroyed || res.writableEnded) return;
    res.statusCode = 400;
    res.end(JSON.stringify({ error: e.message.slice(-1200) }));
  }
}
const tlsDir = process.env.AW_TLS_DIR;
const tlsOptions = () => ({
  cert: readFileSync(tlsDir + "/fullchain.pem"),
  key: readFileSync(tlsDir + "/privkey.pem"),
});
if (tlsDir && (!process.env.AW_ORIGIN || !account))
  throw Error("Задайте AW_ORIGIN и AW_ACCOUNT_FILE для HTTPS");
const server = tlsDir
  ? http2.createSecureServer({ ...tlsOptions(), allowHTTP1: true }, handle)
  : http.createServer(handle);
server.keepAliveTimeout = 90000;
if (tlsDir) server.setTimeout(90000);
if (tlsDir)
  setInterval(() => {
    try {
      server.setSecureContext(tlsOptions());
    } catch {
      console.error("Не удалось обновить TLS-сертификат");
    }
  }, 3600000).unref();
const disconnect = terminals(
  server,
  session,
  (req, id, agentId) => {
    if (
      !req.headers.origin ||
      req.headers.origin !== origin(req) ||
      resetting.has(id)
    )
      return;
    if (agentId)
      return agents.find(
        (a) =>
          a.id === agentId &&
          a.type !== "api" &&
          !projects.some((p) =>
            p.jobs.some((j) => j.worker === agentId && j.status === "running"),
          ),
      );
    return projects.find((p) => p.id === id);
  },
  (a, auth) => {
    a.auth = auth;
    a.until = 0;
    delete a.quota;
    save();
    if (a.type === "codex") {
      const previous = refreshing.get(a);
      if (previous) previous.then(() => refreshCodex(a));
      else refreshCodex(a);
    }
  },
);
server.listen(port, tlsDir ? "0.0.0.0" : "127.0.0.1", () =>
  console.log(
    process.env.AW_ORIGIN || "http://127.0.0.1:" + port,
    account || process.env.AW_PASSWORD
      ? ""
      : "Пароль на этот запуск " + password,
  ),
);
