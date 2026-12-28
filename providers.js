import { readFileSync } from "node:fs";
const script = readFileSync("codex-info.py", "utf8");
export function headers(a) {
  return {
    "Content-Type": "application/json",
    ...(a.key ? { Authorization: "Bearer " + a.key } : {}),
  };
}
function delayMs(s, now) {
  if (!s) return 0;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s) * 1000;
  if (/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(s)) {
    let ms = 0;
    for (const [, n, u] of s.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g))
      ms +=
        Number(n) * { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 }[u];
    return ms;
  }
  return Math.max(0, Date.parse(s) - now) || 0;
}
export function readHeaders(a, model, h, now = Date.now()) {
  const windows = [];
  for (const unit of ["requests", "tokens", "project-tokens"]) {
    const value = (k) => h.get("x-ratelimit-" + k + "-" + unit);
    const remaining = value("remaining"),
      limit = value("limit"),
      reset = delayMs(value("reset"), now);
    if (remaining?.trim() && Number.isFinite(+remaining))
      windows.push({
        unit,
        remaining: +remaining,
        limit: limit === null ? null : +limit,
        reset:
          reset && Number.isFinite(new Date(now + reset).getTime())
            ? now + reset
            : null,
      });
  }
  if (windows.length) {
    a.quota = { model, at: now, windows };
    if (!h.get("retry-after") && !h.get("retry-after-ms")) {
      for (const w of windows)
        if (w.remaining === 0 && w.reset > now)
          a.until = Math.max(a.until || 0, w.reset);
    }
  }
  return (
    (Number(h.get("retry-after-ms")) ||
      delayMs(h.get("retry-after"), now) ||
      Math.max(
        0,
        ...windows.filter((w) => w.remaining === 0).map((w) => w.reset - now),
      )) / 1000
  );
}
export function codexData(data) {
  const limits = data.limits;
  const groups =
    limits.rateLimitsByLimitId && Object.keys(limits.rateLimitsByLimitId).length
      ? limits.rateLimitsByLimitId
      : { codex: limits.rateLimits };
  const windows = [];
  for (const [id, bucket] of Object.entries(groups)) {
    for (const w of [bucket?.primary, bucket?.secondary]) {
      if (Number.isFinite(w?.usedPercent))
        windows.push({
          unit: id,
          minutes: w.windowDurationMins,
          used: w.usedPercent,
          reset: w.resetsAt ? 1000 * w.resetsAt : null,
        });
    }
  }
  const visible = data.models.filter((m) => !m.hidden);
  const main = visible.find((m) => m.isDefault);
  const efforts = {};
  for (const m of visible) {
    const levels = (m.supportedReasoningEfforts || [])
      .map((item) => item.reasoningEffort)
      .filter(
        (level) =>
          typeof level === "string" && /^[a-z0-9_-]{1,32}$/.test(level),
      );
    if (levels.length)
      efforts[m.model || m.id] = {
        levels,
        default: levels.includes(m.defaultReasoningEffort)
          ? m.defaultReasoningEffort
          : undefined,
      };
  }
  return {
    windows,
    efforts,
    defaultModel: main?.model || main?.id,
    models: visible.map((m) => m.model || m.id),
  };
}
export function effortsFor(a) {
  if (a.type === "claude")
    return {
      sonnet: { levels: ["low", "medium", "high"] },
      opus: { levels: ["low", "medium", "high", "xhigh", "max"] },
    };
  if (a.type === "api")
    return {
      "*": { levels: ["none", "minimal", "low", "medium", "high", "xhigh"] },
    };
  return a.efforts || {};
}
export function checkEffort(a, model, effort) {
  if (!effort) return "";
  const catalog = a && effortsFor(a);
  const info = catalog?.[model || a?.defaultModel] || catalog?.["*"];
  if (!info?.levels?.includes(effort))
    throw Error("Выберите доступный уровень рассуждений для этой модели");
  return effort;
}
export function claudeData(a, p, output) {
  let result;
  const windows = new Map();
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    let item;
    try {
      item = JSON.parse(line);
    } catch {
      continue;
    }
    if (item.type === "result") result = item;
    const r = item.rate_limit_info;
    if (item.type === "rate_limit_event" && r) {
      const unit = r.rateLimitType || "Claude";
      windows.set(unit, {
        unit,
        status: r.status,
        used: Number.isFinite(r.utilization) ? r.utilization * 100 : null,
        reset: r.resetsAt ? 1000 * r.resetsAt : null,
      });
    }
  }
  if (windows.size)
    a.quota = { project: p.id, at: Date.now(), windows: [...windows.values()] };
  if (
    [...windows.values()].some((w) => w.status === "rejected") ||
    result?.error === "rate_limit"
  )
    throw Error("usage limit");
  if (result?.is_error || !result) throw Error("Ошибка Claude Code");
  return result.result;
}
export async function discover(a, cliRun) {
  if (a.type === "claude") return ["sonnet", "opus", "haiku"];
  if (a.type === "codex") {
    const raw = await cliRun(a, null, [
      "timeout",
      "25",
      "python3",
      "-c",
      script,
    ]);
    const { windows, models, defaultModel, efforts } = codexData(
      JSON.parse(raw),
    );
    a.efforts = efforts;
    a.defaultModel = defaultModel;
    a.quotaError = !windows.length;
    if (!windows.length) return models;
    const wasQuotaPause = a.quota?.windows.some(
      (w) => w.used >= 100 && w.reset === a.until,
    );
    a.quota = { at: Date.now(), windows };
    const reset = Math.max(
      0,
      ...windows
        .filter(
          (w) =>
            w.unit === "codex" &&
            w.used >= 100 &&
            Number.isFinite(new Date(w.reset).getTime()),
        )
        .map((w) => w.reset),
    );
    if (reset > Date.now()) a.until = reset;
    else if (
      wasQuotaPause &&
      windows.some((w) => w.unit === "codex" && w.used < 100)
    )
      a.until = 0;
    return models;
  }
  const url = new URL(a.url);
  if (!/\/chat\/completions\/?$/.test(url.pathname))
    throw Error("Введите модель вручную для нестандартного адреса");
  url.pathname = url.pathname.replace(/chat\/completions\/?$/, "models");
  const response = await fetch(url, {
    headers: headers(a),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("Каталог моделей · HTTP " + response.status);
  const data = await response.json();
  return (data.data || data.models || []).map((m) => m.id || m.slug);
}
