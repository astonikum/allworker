const $ = (q) => document.querySelector(q),
  main = $("main"),
  nav = $("nav"),
  modal = $("dialog");
const esc = (v) =>
  String(v ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (name) =>
  `<svg class="lucide lucide-${name}" viewBox="0 0 24 24" aria-hidden="true">${glyphs[name] || ""}</svg>`;
const button = (op, i, t = "", label = t, id = "", count) =>
  `<button type="button" data-op="${op}" data-id="${esc(id)}" aria-label="${esc(label)}" title="${esc(label)}">${i ? icon(i) : ""}${esc(t)}${count == null ? "" : counter(count)}</button>`;
const counter = (n) => `<span class="count">${esc(n)}</span>`;
const fact = (symbol, label, value) =>
  value
    ? `<span class="fact" title="${esc(label)}">${icon(symbol)}<span class="sr">${esc(label)}</span><span>${esc(value)}</span></span>`
    : "";
const modelFacts = (model, effort) =>
  fact("cpu", "Модель", model) + fact("brain", "Уровень рассуждений", effort);

const systemDark = matchMedia("(prefers-color-scheme: dark)");
function themeButton() {
  const dark = document.documentElement.dataset.theme === "dark";
  return button(
    "theme",
    dark ? "sun" : "moon",
    "",
    dark ? "Светлая тема" : "Тёмная тема",
  );
}
function applyTheme() {
  document.documentElement.dataset.theme =
    localStorage.getItem("theme") || (systemDark.matches ? "dark" : "light");
  document.querySelectorAll('[data-op="theme"]').forEach((el) => {
    el.outerHTML = themeButton();
  });
}
systemDark.addEventListener("change", applyTheme);
window.addEventListener("storage", (e) => {
  if (e.key === "theme" || !e.key) applyTheme();
});
applyTheme();

const brand =
  '<strong class="brand"><svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><path fill="currentColor" d="M1 22 11 4h7L5 28zm8 6L22 4l4 7-9 17zm12 0 7-13 4 7-3 6z"/></svg>Allworker</strong>';
const bot = (t) =>
  `<svg class="bot ${t}" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="10" fill="currentColor"/><path fill="#202032" d="${t === "claude" ? "M6 12h4V9h12v3h4v11H6z" : t === "codex" ? "M5 11h22v11H5z" : "M6 13h3V9h14v4h3v7h-3v3H9v-3H6z"}"/><path stroke="white" stroke-width="3" d="M12 14v5m8-5v5"/></svg>`;
const statuses = {
  queued: "В очереди",
  running: "В работе",
  done: "Готово",
  question: "Нужен ответ",
  failed: "Ошибка",
  cancelled: "Остановлена",
};
const statusIcon = {
  done: "circle-check",
  running: "loader",
  failed: "circle-alert",
  question: "circle-help",
  cancelled: "circle-stop",
  queued: "clock",
};
const consoleButton = (path = ".") =>
  button("terminal", "terminal", "Консоль", "Консоль", path);
const shells = new Map();
async function openTerminal(path, project = p, cli = null) {
  await Promise.all([import("/xterm.js"), import("/fit.js")]);
  path = path.replace(/^\.\//, "");
  const key = JSON.stringify([project?.id, path, cli?.id]);
  if (shells.has(key)) return shells.get(key)();
  const panel = document.createElement("dialog");
  panel.className = "shell";
  panel.setAttribute("aria-label", "Консоль проекта");
  panel.innerHTML = `<header>${icon("terminal")}<b>${esc(cli ? cli.name : project.name)}</b><small>${esc(cli ? "Вход" : path === "." ? "/work" : "/work/" + path)}</small><div class="grow"></div>
    <button title="Прервать команду">Ctrl+C</button><button aria-label="Развернуть или уменьшить" title="Развернуть или уменьшить">${icon("maximize-2")}</button>
    <button title="Свернуть" aria-label="Свернуть">${icon("minus")}</button><button title="Завершить сеанс" aria-label="Завершить сеанс">${icon("x")}</button></header><div class="viewport"></div>`;
  document.body.append(panel);
  const [interrupt, expand, hide, end] = panel.querySelectorAll("button");
  const viewport = panel.querySelector(".viewport");
  const status = panel.querySelector("small");
  const label = status.textContent;
  status.textContent = cli ? "Запуск входа…" : "Подключение…";
  const term = new Terminal({
    disableStdin: true,
    cursorBlink: true,
    fontSize: 14,
    fontFamily: "Menlo, Consolas, monospace",
    theme: {
      background: "#171924",
      foreground: "#ecedf6",
      red: "#ff8a91",
      green: "#86dfac",
      cyan: "#77ddcb",
      brightCyan: "#87e3d1",
      blue: "#939bff",
      brightBlue: "#adb4ff",
    },
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  if (cli) panel.classList.add("full");
  panel.showModal();
  term.open(viewport);
  const url = new URL("/terminal", location.href);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  url.search = new URLSearchParams(
    cli ? { agent: cli.id } : { project: project.id, folder: path },
  );
  const socket = new WebSocket(url);
  socket.binaryType = "arraybuffer";
  const send = (data) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
  };
  const resize = () => send([term.rows, term.cols]);
  term.onResize(resize);
  term.onData((data) => {
    for (let i = 0; i < data.length; i += 32000) send(data.slice(i, i + 32000));
  });
  socket.onopen = () => {
    resize();
    if (panel.open) term.focus();
  };
  socket.onmessage = (e) => {
    if (term.options.disableStdin) {
      status.textContent = label;
      term.options.disableStdin = false;
      if (panel.open) term.focus();
    }
    term.write(new Uint8Array(e.data));
  };
  const observer = new ResizeObserver(() => {
    if (panel.open) fit.fit();
  });
  observer.observe(viewport);
  function show() {
    if (!panel.open) panel.showModal();
    fit.fit();
    term.focus();
  }
  function dispose() {
    shells.delete(key);
    panel.onclose = null;
    socket.onclose = socket.onmessage = socket.onopen = null;
    socket.close();
    observer.disconnect();
    term.dispose();
    panel.remove();
  }
  socket.onclose = (e) => {
    if (cli && e.code === 1000) {
      dispose();
      sync(true).catch(warn);
      return;
    }
    if (!panel.open) return dispose();
    status.textContent = label;
    term.options.disableStdin = true;
    term.writeln(
      "\r\n" +
        (e.reason ||
          (e.wasClean && e.code === 1000
            ? "Сеанс завершён"
            : "Соединение прервано")),
    );
    interrupt.textContent = "Повторить";
    interrupt.onclick = () => {
      dispose();
      openTerminal(path, project, cli);
    };
  };
  interrupt.onclick = () => {
    send("\x03");
    term.focus();
  };
  expand.onclick = () => {
    panel.classList.toggle("full");
    show();
  };
  hide.onclick = () => panel.close();
  panel.oncancel = (e) => e.preventDefault();
  panel.onclose = () => {
    if (socket.readyState === WebSocket.CLOSED) dispose();
  };
  end.onclick = dispose;
  shells.set(key, show);
  show();
}

const browser = document.createElement("dialog");
browser.className = "explorer";
document.body.append(browser);
let folder = ".",
  sort = "name",
  reverse = false,
  tiles = false;
let repos = [],
  repo,
  gitData,
  historyTab = false;
async function openGit(path) {
  if (path === undefined) {
    repos = await api("repos");
    if (!repos.length)
      return popup(
        "Git",
        "<p>В проекте ещё нет репозиториев. Попросите агента выполнить git init или клонировать репозиторий в /work.</p>" +
          button(
            "github",
            "key-round",
            p.githubLogin ? "@" + p.githubLogin : "Подключить GitHub",
          ),
      );
    path = repos[0];
  }
  const data = await api("git", { repo: path });
  repo = path;
  gitData = data;
  if (!browser.open) browser.showModal();
  await renderGit();
}
async function renderGit() {
  if ($("[role=alert]")) document.body.append($("[role=alert]"));
  const { history, branch, changes } = gitData;
  browser.innerHTML = `<header>${button("back", "arrow-left", "К чату")}<div class="grow"></div>${consoleButton(repo)}${button("gitRefresh", "refresh-cw", "", "Обновить")}${button("github", "key-round", p.githubLogin ? "@" + p.githubLogin : "GitHub", "GitHub")}</header>
 <div class="path">${icon("git-fork")}<select id="repo" aria-label="Репозиторий">${repos.map((r) => `<option value="${esc(r)}" ${r === repo ? "selected" : ""}>${esc(r === "." ? p.name : r)}</option>`).join("")}</select>${fact("git-branch", "Ветка", branch)}</div>
 <div class="git"><section><div class="tabs">${button("changes", "files", "Изменения", "Изменения", "", changes.length)}${button("history", "history", "История")}</div>
 ${historyTab ? history.map(([sha, author, date, title]) => `<button data-op="commit" data-id="${sha}">${icon("git-commit-horizontal")}<span>${esc(title)}<span class="facts commit"><code>${esc(sha.slice(0, 7))}</code>${fact("user", "Автор", author)}${fact("calendar", "Дата", date)}</span></span></button>`).join("") || "<p>Коммитов пока нет</p>" : changes.map((f) => `<button data-op="diff" data-id="${esc(f.name)}"><code>${esc(f.status)}</code><span>${esc(f.name)}</span></button>`).join("") || "<p>Изменений нет</p>"}</section><article id="patch"></article></div>`;
  $("#repo").onchange = (e) => openGit(e.target.value).catch(warn);
  browser
    .querySelector("[data-op=" + (historyTab ? "history" : "changes") + "]")
    .classList.add("selected");
  const first = browser.querySelector(".git section>button");
  if (first) await patch(first.dataset.op, first.dataset.id);
}
async function patch(op, id) {
  const panel = $("#patch");
  browser
    .querySelectorAll(".git section>button")
    .forEach((el) => el.classList.toggle("selected", el.dataset.id === id));
  panel.textContent = "Загрузка…";
  const body = await api("diff", {
    repo,
    ...(op === "commit" ? { commit: id } : { file: id }),
  });
  if (browser.querySelector(".git section>button.selected")?.dataset.id !== id)
    return;
  panel.innerHTML =
    "<b>" +
    esc(id) +
    "</b><pre>" +
    body
      .split("\n")
      .map(
        (line) =>
          `<span class="${line.startsWith("+") ? "plus" : line.startsWith("-") ? "minus" : line.startsWith("@@") ? "range" : ""}">${esc(line) || " "}</span>`,
      )
      .join("") +
    "</pre>";
  panel.scrollTop = 0;
}

async function explore(path) {
  const items = await api("files", { name: path });
  folder = path;
  files = items;
  if (!browser.open) browser.showModal();
  paint();
}
function paint() {
  if ($("[role=alert]")) document.body.append($("[role=alert]"));
  const parts = folder.split("/");
  const sorted = files
    .slice()
    .sort(
      (a, b) =>
        Number(b.folder) - Number(a.folder) ||
        (reverse ? -1 : 1) *
          (sort === "name"
            ? a.name.localeCompare(b.name, "ru", { numeric: true })
            : a[sort] - b[sort]),
    );
  const header = (key, title) =>
    button(
      "sort",
      sort === key ? (reverse ? "arrow-down" : "arrow-up") : "",
      title,
      title,
      key,
    );
  browser.innerHTML = `<header>${button("back", "arrow-left", "К чату")}<div class="grow"></div>${consoleButton(folder)}${button("reload", "refresh-cw", "", "Обновить")}${button("tiles", tiles ? "list" : "layout-grid", "", "Изменить вид")}${button("upload", "upload", "Загрузить")}</header>
 <div class="path">${parts.map((s, i) => button("dir", i ? "chevron-right" : "folder", i ? s : p.name, i ? s : p.name, parts.slice(0, i + 1).join("/"))).join("")}<div class="grow"></div><input id="search" type="search" placeholder="Поиск в папке" aria-label="Поиск в папке"></div>
 <div class="entries ${tiles ? "tiles" : ""}">${tiles ? "" : `<div class="row heading">${header("name", "Имя")}${header("modified", "Изменён")}${header("size", "Размер")}</div>`}
 ${
   sorted
     .map((item) => {
       const { name, modified, size, folder: isDir } = item;
       const type = isDir
         ? "folder"
         : /\.(png|webp|jpg|jpeg)$/i.test(name)
           ? "image"
           : /\.(ts|tsx|js|json|css|py|html)$/.test(name)
             ? "file-code"
             : "file-text";
       return `<button class="row" data-op="${isDir ? "dir" : "file"}" data-id="${esc(folder + "/" + name)}"><span>${icon(type)}<span>${esc(name)}</span></span><small>${dateTime(modified)}</small><small>${isDir ? "" : size < 1024 ? size + " Б" : size < 1048576 ? Math.ceil(size / 1024) + " КБ" : (size / 1048576).toFixed(1) + " МБ"}</small></button>`;
     })
     .join("") || "<p>Папка пуста</p>"
 }</div><footer>Всего${counter(files.length)}</footer>`;
}

let correction,
  state = { projects: [], agents: [] },
  p,
  view = "chat",
  side = "queue",
  mode = "task",
  files = [],
  current,
  syncId = 0,
  sending = false,
  timer,
  recording,
  preview;
function warn(e) {
  let el = $("[role=alert]");
  (modal.open ? modal : browser.open ? browser : document.body).append(el);
  el.innerHTML = eventTitle(e.message);
  el.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (el.hidden = true), 5500);
}
async function api(op, b = {}, withState = false) {
  const request = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ project: p?.id, op, ...b, withState }),
  };
  const read = [
    "state",
    "activity",
    "files",
    "file",
    "repos",
    "git",
    "diff",
    "screen",
  ].includes(op);
  let r;
  try {
    r = await fetch("/api", {
      ...request,
      signal: op === "state" ? AbortSignal.timeout(4500) : undefined,
    });
  } catch {
    // Replaying a write could enqueue another task or create a second project.
    if (!read)
      throw Error("Связь прервалась. Проверьте результат перед повтором.");
    try {
      r = await fetch("/api", {
        ...request,
        signal: AbortSignal.timeout(op === "state" ? 8000 : 45000),
      });
    } catch {
      throw Error("Нет связи с сервером");
    }
  }
  if (r.status === 401) {
    browser.close();
    login((await r.json()).named);
    throw Error(
      op === "login" ? "Неверное имя или пароль" : "Войдите в Allworker",
    );
  }
  const data = await r.json();
  if (!r.ok) throw Error(data.error);
  return data;
}
function popup(title, body, op = "", submit = "Сохранить") {
  if ($("[role=alert]")) document.body.append($("[role=alert]"));
  modal.innerHTML = `<form><header><h2>${title}</h2>${op === "login" ? themeButton() : button("close", "x", "", "Закрыть")}</header>${body}${op ? `<button class="primary">${submit}</button>` : ""}</form>`;
  modal.showModal();
  modal.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    if (!op) return;
    const b = Object.fromEntries(new FormData(f));
    if (op === "routing") {
      b.order =
        b.policy === "ordered" ? new FormData(f).getAll("executor") : null;
      b.exact = !!b.exact;
    }
    if (op === "agent" && b.type === "api")
      b.models = Array.from(
        f.querySelectorAll("datalist option"),
        (o) => o.value,
      );
    const submit = f.querySelector(".primary");
    submit.disabled = true;
    const label = submit.textContent;
    if (op === "github") submit.textContent = "Проверяем GitHub…";
    if (op === "parallel") submit.textContent = "Копируем файлы…";
    if (op === "project") submit.textContent = "Создаём проект…";
    try {
      const result = await api(op, b, true);
      if (!f.isConnected || !modal.open) return applyState(result.state);
      modal.close();
      if (op === "deleteProject") {
        localStorage.removeItem("choice:" + b.project);
        view = "projects";
        mode = "task";
      }
      if (op === "project" || op === "parallel") {
        if ($("#draft")) $("#draft").value = "";
        mode = "task";
        view = "chat";
        p = { id: result.id };
        side = "queue";
        if (innerWidth < 760) document.body.classList.remove("menu");
      }
      if (op === "agent") {
        view = "agents";
        if (b.type !== "api") api("prepareLogin").catch(() => {});
      }
      if (op === "login") state = result.state;
      applyState(result.state);
      if (op === "github") {
        f.reset();
        if (browser.open)
          browser.querySelector('[data-op="github"]').lastChild.textContent =
            "@" + p.githubLogin;
        warn({ message: "GitHub подключён" });
      }
    } catch (e) {
      warn(e);
    } finally {
      submit.disabled = false;
      submit.textContent = label;
    }
  };
}
function field(name, title, value = "", type = "text", required = true) {
  return `<label>${title}<input ${required ? "required" : ""} name="${name}" type="${type}" value="${esc(value)}"></label>`;
}
function login(named) {
  if (!modal.open || !modal.querySelector("[name=password]"))
    popup(
      brand,
      (named ? field("username", "Имя пользователя") : "") +
        field("password", "Пароль сервера", "", "password"),
      "login",
      "Войти",
    );
}
const agent = (id) => state.agents.find((a) => a.id === id);
const pending = (j) => ["running", "question", "queued"].includes(j.status);
const timeFormat = new Intl.DateTimeFormat("ru", {
  hour: "2-digit",
  minute: "2-digit",
});
const time = (t) => timeFormat.format(t);
async function sync(force = false) {
  const id = ++syncId;
  const watch =
    view === "chat" && current?.status === "running" ? current.id : undefined;
  const next = await api("state", {
    watch,
    from: timeline.get(watch)?.length || 0,
    revision: force ? undefined : state.revision,
  });
  if (id !== syncId) return;
  appendRows(next.tail);
  delete next.tail;
  if (!next.projects) {
    if (
      view !== "agents" ||
      !state.agents.some((a) =>
        [a.until, ...(a.quota?.windows || []).map((w) => w.reset)].some(
          (t) => t && Date.now() >= t && Date.now() - t < 5000,
        ),
      )
    )
      return;
  }
  if (next.projects) state = next;
  render(force);
}
function applyState(next) {
  syncId++;
  if (!state.revision || next.revision >= state.revision) state = next;
  render();
}
function render(force = true) {
  const prev = p?.id || sessionStorage.getItem("project");
  p = state.projects.find((x) => x.id === prev) || state.projects[0];
  if (!p && view === "chat") view = "projects";
  if (p) sessionStorage.setItem("project", p.id);
  current = p?.jobs.find(pending);
  if (mode === "correct" && current?.id !== correction?.id) {
    warn(Error("Задача изменилась. Выберите режим отправки заново."));
    mode = "expired";
  }
  const scrolls = new Map(
    [...document.querySelectorAll(".activity[open]")].map((el) => {
      const list = el.querySelector("ol");
      return [
        el.dataset.job,
        list.scrollHeight - list.scrollTop - list.clientHeight < 48
          ? Infinity
          : list.scrollTop,
      ];
    }),
  );
  const draft = $("#draft"),
    text = draft?.value,
    focus = document.activeElement === draft;
  const area = $(".feed"),
    bottom = area ? area.scrollHeight - area.scrollTop - area.clientHeight : 0,
    top = area?.scrollTop;
  nav.innerHTML = `<header>${brand}${button("menu", "panel-left", "", "Меню")}</header>
 ${button("projects", "layers", "Все проекты")}${button("agents", "bot", "Агенты")}
 <section><header>Проекты${button("new", "plus", "", "Создать проект")}</header>
 ${state.projects.map((x, i) => `<button data-op="open" data-id="${x.id}" class="${p === x && view === "chat" ? "selected" : ""}"><span class="folder c${i % 4}">${icon(["box", "orbit", "component", "hexagon"][i % 4])}</span><span>${esc(x.name)}</span>${x.jobs.some((j) => j.status === "running") ? '<b class="dot"></b>' : ""}</button>`).join("")}</section>
 <footer>${icon("hard-drive")}<span>Личный сервер</span>${themeButton()}${button("lock", "lock-keyhole", "", "Заблокировать")}</footer>`;
  nav.querySelector('[data-op="' + view + '"]')?.classList.add("selected");
  main.innerHTML = `<header>${button("menu", "menu", "", "Меню")}${view === "chat" ? `<h1>${esc(p.name)}</h1>${button("manage", "settings-2", "", "Настройки проекта", p.id)}${button("routing", "workflow", "", "Маршрутизация", p.id)}<div class="grow"></div>${button("screen", "monitor", "", "Снимок экрана")}${consoleButton()}${button("git", "git-branch", "Git")}${button("panel", "panel-right", "", "Панель проекта")}` : `<h1>${view === "agents" ? "Агенты" : "Проекты"}</h1><div class="grow"></div>${view === "agents" ? button("add", "plus", "Добавить агента") : button("new", "plus", "Создать проект")}`}</header>${view === "chat" ? chat() : listing()}`;
  if ($("#draft")) {
    for (const el of document.querySelectorAll(".activity[open]")) {
      const list = el.querySelector("ol");
      const pos = scrolls.get(el.dataset.job);
      list.scrollTop = Number.isFinite(pos) ? pos : list.scrollHeight;
    }
    $("#draft").value = text || "";
    taskModel();
    if (focus) {
      $("#draft").focus();
      $("#draft").setSelectionRange(draft.selectionStart, draft.selectionEnd);
    }
    $(".feed").scrollTop = bottom < 60 || force ? $(".feed").scrollHeight : top;
  }
}
const calendar = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "short",
});
function dateTime(ms) {
  if (!Number.isFinite(new Date(ms).getTime())) return "Неизвестно";
  return `<time class="stamp" datetime="${new Date(ms).toISOString()}"><span>${calendar.format(ms)}</span><b>${eventTime.format(ms)}</b></time>`;
}
function limits(a) {
  const q = a.quota;
  if (!q?.windows.length)
    return a.quotaError
      ? '<small class="problem">Квота недоступна</small>'
      : "";
  const labels = {
    five_hour: "5 часов",
    seven_day: "7 дней",
    seven_day_opus: "Opus",
    seven_day_sonnet: "Sonnet",
    tokens: "Токены",
    requests: "Запросы",
    "project-tokens": "Токены проекта",
  };
  return `<div class="limits">${q.windows
    .map((w) => {
      const duration =
        w.minutes === 300
          ? "5 часов"
          : w.minutes === 10080 || w.unit.startsWith("seven_day_")
            ? "7 дней"
            : w.minutes
              ? w.minutes + " мин"
              : "";
      const title =
        w.unit === "codex" && duration ? "" : labels[w.unit] || w.unit;
      const percent =
        w.used ?? (w.limit ? (100 * w.remaining) / w.limit : null);
      const label = w.remaining != null ? "Осталось" : "Использовано";
      const amount =
        w.remaining != null
          ? w.remaining.toLocaleString("ru")
          : w.used != null
            ? w.used.toLocaleString("ru", { maximumFractionDigits: 8 }) + "%"
            : {
                allowed: "Доступно",
                allowed_warning: "Близко к лимиту",
                rejected: "Лимит исчерпан",
              }[w.status] || "Нет данных";
      return `<div>
      <div class="metric"><b>${esc(title || duration)}</b>${title && duration ? fact("clock", "Период", duration) : ""}</div>
      <div class="metric"><span>${w.remaining != null || w.used != null ? label : "Статус"}</span><strong>${esc(amount)}</strong></div>
      ${Number.isFinite(percent) ? `<progress max="100" value="${Math.max(0, Math.min(100, percent))}" aria-label="${label}"></progress>` : ""}
      ${w.limit != null ? `<div class="metric"><span>Лимит</span><b>${w.limit.toLocaleString("ru")}</b></div>` : ""}
      <div class="metric"><span>${w.reset && w.reset < Date.now() ? "Окно завершилось" : "Сброс"}</span>${w.reset ? dateTime(w.reset) : "Неизвестно"}</div>
    </div>`;
    })
    .join(
      "",
    )}</div><div class="facts measured">${fact("cpu", "Источник", q.model)}${a.quotaError ? '<b class="problem">Нет связи</b>' : ""}<span>Последний замер</span>${dateTime(q.at)}</div>`;
}
function autoOption(value) {
  return value
    ? `<optgroup label="Авто"><option value="">${esc(value)}</option></optgroup>`
    : '<option value="">Авто</option>';
}
function modelList(a) {
  return [...new Set([a.model, ...(a.models || [])].filter(Boolean))]
    .map((m) => `<option value="${esc(m)}">${esc(m)}</option>`)
    .join("");
}
function effortPicker(el, a, model, selected) {
  el.removeAttribute("aria-invalid");
  const base = a?.model || a?.defaultModel;
  const catalog = a?.efforts;
  const info = catalog?.[model || base] || catalog?.["*"];
  const levels = info?.levels || [];
  const value = selected ?? (!model || model === base ? a?.effort : "");
  el.parentElement.hidden = el.disabled = !levels.length;
  el.innerHTML =
    autoOption(info?.default) +
    levels
      .map((level) => `<option value="${esc(level)}">${esc(level)}</option>`)
      .join("");
  el.value = levels.includes(value) ? value : "";
  el.title = "Уровень рассуждений";
}
function choiceForProject() {
  const saved = localStorage.getItem("choice:" + p.id);
  if (saved) return JSON.parse(saved);
  const last = p.jobs.at(-1);
  if (last?.target)
    return { agent: last.target, model: last.model, effort: last.effort };
}
function rememberChoice(choice) {
  localStorage.setItem("choice:" + p.id, JSON.stringify(choice));
  taskModel();
}
function taskModel() {
  const el = $("#model"),
    target = $("#target");
  const choice = choiceForProject();
  const effort = $("#effort");
  if (mode === "correct") {
    el.disabled = true;
    const level = current.usedEffort || current.effort;
    effort.disabled = true;
    effort.parentElement.hidden = !level;
    effort.innerHTML = `<option value="">${esc(level)}</option>`;
    el.innerHTML = `<option value="">${esc(current.usedModel || current.model || "Модель")}</option>`;
    return;
  }
  target.querySelector("option:disabled")?.remove();
  if (choice?.agent) {
    if (![...target.options].some((o) => o.value === choice.agent)) {
      target.add(new Option("Недоступен", choice.agent));
      target.lastElementChild.disabled = true;
    }
    target.value = choice.agent;
  }
  const a = agent(target.value);
  const options = a
    ? modelList({ ...a, models: [...(a.models || []), choice?.model] })
    : [...target.options]
        .slice(1)
        .map((o) => {
          const models = modelList(agent(o.value));
          return models
            ? `<optgroup label="${esc(o.text)}" data-agent="${o.value}">${models}</optgroup>`
            : "";
        })
        .join("");
  el.innerHTML =
    (a?.model
      ? ""
      : a?.defaultModel
        ? autoOption(a.defaultModel)
        : `<option value="">Модель</option>`) + options;
  el.disabled = !options;
  el.title = "Модель задачи";
  if (
    choice?.model &&
    choice.agent === a?.id &&
    [...el.options].some((o) => o.value === choice.model)
  )
    el.value = choice.model;
  const single =
    target.options.length === 2 ? agent(target.options[1].value) : null;
  const selected =
    a && choice?.agent === a.id && choice.model === el.value
      ? choice.effort
      : undefined;
  effortPicker(effort, a || single, el.value, selected);
  if (selected && effort.value !== selected) {
    effort.parentElement.hidden = effort.disabled = false;
    effort.add(new Option(selected, selected, true, true));
    effort.lastElementChild.disabled = true;
    effort.parentElement.title = "Уровень недоступен";
    effort.setAttribute("aria-invalid", "true");
  }
}
function defaultPicker(a) {
  return `<label>Модель по умолчанию<select id="default-model">${a.type === "api" ? "" : autoOption(a.defaultModel)}${modelList(a)}<option data-manual value="">Другая модель…</option></select></label>
  <input name="model" aria-label="ID модели" hidden value="${esc(a.model)}" placeholder="ID модели">
  <label hidden>Уровень рассуждений<select name="effort"></select></label>`;
}
function bindDefault(a) {
  const select = $("#default-model"),
    input = modal.querySelector("[name=model]");
  select.value = a.model;
  const update = () =>
    effortPicker(modal.querySelector("[name=effort]"), a, input.value.trim());
  update();
  input.oninput = update;
  select.onchange = () => {
    input.hidden = !select.selectedOptions[0]?.hasAttribute("data-manual");
    input.required = !input.hidden || a.type === "api";
    if (input.hidden) input.value = select.value;
    else input.select();
    update();
  };
}
function configure(a) {
  popup(
    esc(a.name),
    `<input type="hidden" name="agent" value="${a.id}">
 <div id="default-picker">${defaultPicker(a)}</div>
 ${a.type !== "claude" && a.connected !== false ? button("catalog", "refresh-cw", a.type === "codex" ? "Обновить модели и квоты" : "Загрузить модели", "Обновить каталог", a.id) : ""}
 <div id="catalog"></div><div id="quota">${limits(a)}</div>
 ${a.type === "api" ? field("key", a.hasKey ? "Новый ключ API" : "Ключ API", "", "password", false) : ""}`,
    "configure",
  );
  bindDefault(a);
}

function eligible(project, a) {
  return (
    a.id !== project.reviewer &&
    a.connected &&
    a.enabled &&
    !project.paused?.includes(a.id) &&
    (!project.order || project.order.includes(a.id))
  );
}
function projectId(project) {
  return `<input type="hidden" name="project" value="${project.id}">`;
}
function manage(project) {
  const parent = state.projects.find((x) => x.id === project.parent);
  popup(
    "Настройки проекта",
    projectId(project) +
      field("name", "Название", project.name) +
      `<label>Приоритет<select name="priority">${[
        [1, "Высокий"],
        [0, "Обычный"],
        [-1, "Низкий"],
      ]
        .map(
          ([value, label]) =>
            `<option value="${value}" ${value === (project.priority || 0) ? "selected" : ""}>${label}</option>`,
        )
        .join("")}</select></label>
   ${parent ? fact("git-fork", "Исходный проект", parent.name) : ""}
   <div class="actions">${button("routing", "workflow", "Маршрутизация", "Маршрутизация", project.id)}
   ${button("settings", "list-checks", "Правила и ревью", "Правила и ревью", project.id)}
   ${button("parallel", "git-fork", "Параллельная задача", "Параллельная задача", project.id)}
   ${button("deleteProject", "trash-2", "Удалить проект", "Удалить проект", project.id)}</div>`,
    "manage",
  );
}
function pauseButton(project, id) {
  return project.paused?.includes(id)
    ? button("resumeProject", "play", "", "Вернуть в проект", id)
    : button("pauseProject", "pause", "", "Пауза в проекте", id);
}
function routeStatus(project, a) {
  return !a.connected
    ? "Нет подключения"
    : !a.enabled
      ? "Общая пауза"
      : project.paused?.includes(a.id)
        ? "Пауза в проекте"
        : a.capped
          ? a.quotaError
            ? "Нет данных о квоте"
            : "Порог расхода"
          : a.until > Date.now()
            ? "Лимит исчерпан"
            : esc(a.model || a.defaultModel || a.type);
}
function routing(project) {
  const reviewer = agent(project.reviewer);
  const order = project.order || [];
  const items = state.agents
    .filter((a) => a.id !== project.reviewer)
    .sort(
      (a, b) =>
        (order.includes(a.id) ? order.indexOf(a.id) : Infinity) -
        (order.includes(b.id) ? order.indexOf(b.id) : Infinity),
    );
  popup(
    "Маршрутизация",
    projectId(project) +
      `<label>Выбор исполнителя<select name="policy"><option value="auto">Автоматически</option><option value="ordered" ${project.order ? "selected" : ""}>По порядку</option></select></label>
    <div class="route-start">${icon("inbox")}${esc(project.name)}</div>
    <div class="route-list">${icon("arrow-down")}${
      items
        .map(
          (a) => `<div class="route-node">
      <span class="link-arrow">${icon("arrow-down")}</span>
      <input type="checkbox" name="executor" value="${a.id}" aria-label="Включить в маршрут ${esc(a.name)}" ${!project.order || order.includes(a.id) ? "checked" : ""}>
      ${bot(a.type)}<div class="grow"><b>${esc(a.name)}</b><small>${routeStatus(project, a)}</small></div>
      ${button("earlier", "arrow-up", "", "Выше", a.id)}${button("later", "arrow-down", "", "Ниже", a.id)}
      ${pauseButton(project, a.id)}
    </div>`,
        )
        .join("") || "<p>Нет исполнителей</p>"
    }</div>
    <div class="route-end">${icon("arrow-down")}${reviewer ? `<div class="route-node">${icon("scan-eye")}<div class="grow">Ревью от ${esc(reviewer.name)}<small>${routeStatus(project, reviewer)}</small></div>${pauseButton(project, reviewer.id)}</div>` : fact("circle-check", "Выход", "Результат")}</div>
    <label class="exact"><input type="checkbox" name="exact" ${project.exact ? "checked" : ""}>Только та же модель и уровень</label>
    <p class="hint">Явный выбор в чате имеет приоритет. Пауза действует сразу. Если агент работает, контейнер перезапустится.</p>`,
    "routing",
  );
}
function listing() {
  const agents = view === "agents",
    list = agents ? state.agents : state.projects;
  if (!list.length)
    return `<article><h2>${agents ? "Подключите первого агента" : "Создайте первый проект"}</h2></article>`;
  return `<article>${list
    .map((a) => {
      if (!agents) {
        const tasks = a.jobs.filter(pending);
        return `<section class="line project">${icon("box")}${button("open", "", a.name, a.name, a.id)}<div class="grow"></div>${[
          "running",
          "question",
          "queued",
        ]
          .map((status) => {
            const n = tasks.filter((j) => j.status === status).length;
            return n
              ? `<span class="${status}">${statuses[status]}${counter(n)}</span>`
              : "";
          })
          .join(
            "",
          )}${a.priority ? fact("flag", "Приоритет", a.priority === 1 ? "Высокий" : "Низкий") : ""}${button("manage", "settings-2", "", "Настройки проекта", a.id)}</section>`;
      }
      const job = state.projects.find((x) =>
        x.jobs.some((j) => j.worker === a.id && j.status === "running"),
      );
      const limited = a.until > Date.now() || a.capped;
      const status = !a.connected
        ? "Нет подключения"
        : !a.enabled
          ? "На паузе"
          : job
            ? "В работе"
            : limited
              ? a.capped
                ? a.quotaError
                  ? "Нет данных о квоте"
                  : "Порог расхода"
                : "Лимит исчерпан"
              : "Свободен";
      return `<section class="connection"><div class="line">${bot(a.type)}
      <b>${esc(a.name)}</b><div class="grow"></div>
      ${a.type === "api" ? "" : button("access", a.connected ? "log-in" : "", a.connected ? "" : "Войти", a.connected ? "Войти заново" : "Войти", a.id)}
      ${button("configure", "settings-2", "Модель", "Модели и квоты", a.id)}
      ${button("budget", "gauge", "", "Порог расхода", a.id)}
      ${button("toggle", a.enabled ? "pause" : "play", "", a.enabled ? "Приостановить" : "Включить", a.id)}
    </div>
    <div class="facts">${modelFacts(a.model || a.defaultModel || (a.type === "api" ? "API" : "CLI"), a.effort)}
      ${a.cap < 100 ? fact("gauge", "Порог расхода", a.cap + "%") : ""}
      <span class="availability ${job ? "running" : status === "Свободен" ? "done" : limited || !a.connected ? "problem" : ""}">${status}</span>
      ${job ? fact("box", "Проект", job.name) : a.until > Date.now() && !a.quota?.windows.some((w) => w.reset === a.until) ? dateTime(a.until) : ""}
    </div>${limits(a)}</section>`;
    })
    .join("")}</article>`;
}
function chat() {
  main.dataset.mode = mode;
  main.dataset.side = side;
  const list = p.jobs.filter(pending);
  return `<div class="workspace"><div class="thread"><div class="feed"><article>${p.jobs.length ? p.jobs.map(message).join("") : `<h2>С чего начнём?</h2>${state.agents.some((a) => a.connected !== false) ? "" : button("agents", "bot", "Агенты")}`}</article></div>
 <div class="compose"><div class="tabs">${button("task", "list-plus", "Новая задача")}${current ? button("correct", "corner-up-left", "Корректировка") : ""}<div class="grow"></div>${button("parallel", "git-fork", "Параллельно", "Параллельная задача", p.id)}</div>
 ${mode === "correct" ? `<div class="ref">${icon("corner-up-left")}<span>${esc(current.text)}</span></div>` : mode === "expired" ? "<small>Задача завершилась. Выберите режим заново.</small>" : ""}
 <div class="input"><textarea id="draft" rows="2" placeholder="${mode === "task" ? "Опишите задачу…" : "Что изменить в текущей задаче?"}"></textarea><footer>${button("upload", "paperclip", "", "Загрузить в проект")}<input hidden type="file" id="file">
 <label class="picker">${icon("shuffle")}<select id="target" aria-label="Исполнитель" ${mode === "correct" ? "disabled" : ""}><option value="">${mode === "correct" ? esc(current?.agent || "Авто") : "Авто"}</option>${state.agents
   .filter((a) => eligible(p, a))
   .map((a) => `<option value="${a.id}">${esc(a.name)}</option>`)
   .join(
     "",
   )}</select></label><select id="model" aria-label="Модель задачи"></select><label class="picker reasoning" hidden title="Уровень рассуждений">${icon("brain")}<select id="effort" aria-label="Уровень рассуждений"></select></label><div class="grow"></div>${button("voice", recording ? "square" : "mic", "", "Голосовая запись")}${button("send", "arrow-up", "", "Отправить")}</footer></div></div></div>
 <aside><div class="tabs">${button("queue", "list-todo", "Задачи", "Задачи", "", list.length)}${button("files", "folder", "Файлы")}${button("hide", "x", "", "Закрыть")}</div>
 ${
   ["running", "question", "queued", "failed", "done", "cancelled"]
     .map((s) => {
       const items = p.jobs.filter((j) => j.status === s);
       return items.length
         ? `<h3>${statuses[s]}${counter(items.length)}</h3>${items.map((j) => `<button class="job ${s}" data-op="jump" data-id="${j.id}">${icon(statusIcon[s])}<span>${esc(j.text.slice(0, 95))}<small>${jobAgent(j)}</small></span></button>`).join("")}`
         : "";
     })
     .join("") || "<p>Задач пока нет</p>"
 }</aside></div>`;
}
function media(s) {
  const names = [
    ...s.matchAll(
      /(?:^|[\s`(])(?:\/work\/|\.\/)?([\p{L}\d_./-]+\.(?:png|jpe?g|webp|wav|mp3|webm|mp4))(?=$|[\s`),.])/giu,
    ),
  ];
  return names
    .map((m) => button("file", "paperclip", m[1], m[1], "./" + m[1]))
    .join("");
}
const timeline = new Map(),
  expanded = new Map();
const eventTime = new Intl.DateTimeFormat("ru", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
function formatted(text) {
  return esc(text).replace(
    /\x60{3}[^\n\x60]*\n([\s\S]*?)\x60{3}|\x60([^\n\x60]+)\x60|\*\*([^*]+)\*\*/g,
    (_, block, code, bold) =>
      block !== undefined
        ? "<pre>" + block.trimEnd() + "</pre>"
        : code !== undefined
          ? "<code>" + code + "</code>"
          : "<b>" + bold + "</b>",
  );
}
function eventBody(row) {
  if (!row.body) return "";
  if (row.kind === "message")
    return '<div class="comment">' + formatted(row.body) + "</div>";
  if (row.kind === "file" || row.kind === "plan")
    return row.body
      .split("\n")
      .map((line) => {
        const file = line.match(/^([+~−]) (.+)$/);
        if (row.kind === "file" && file) {
          const path = file[2].replace(/^(?:\/work\/|\.\/)/, "");
          if (file[1] !== "−" && !path.startsWith("/"))
            return button(
              "file",
              file[1] === "+" ? "file-plus" : "file-pen",
              path,
              file[1] === "+" ? "Добавлен" : "Изменён",
              "./" + path,
            );
          return file[1] === "−"
            ? fact("file-minus", "Удалён", file[2])
            : fact("file-code", "Файл", file[2]);
        }
        const step = line.match(/^([✓○]) (.+)$/);
        return step
          ? fact(
              step[1] === "✓" ? "circle-check" : "circle",
              step[1] === "✓" ? "Готово" : "В плане",
              step[2],
            )
          : "<pre>" + esc(line) + "</pre>";
      })
      .join("");
  const body = row.body.trimEnd();
  const pre = "<pre>" + esc(body) + "</pre>";
  if (body.length < 420 && body.split("\n", 7).length < 7) return pre;
  const first = body.trimStart().split("\n", 1)[0].slice(0, 100);
  return `<details class="output-text"><summary>${esc(first)}…</summary>${pre}</details>`;
}
// Historical activity titles contain display fields. Leave commands and messages intact.
function eventTitle(title) {
  if (!title) return "";
  const parts = title.split(" · ");
  const modelIndex = parts[0] === "Ревью" ? 2 : 1;
  const retry = title.match(/^Повтор через (\d+(?:\.\d+)?) с$/);
  if (retry) return `<span>Повтор через${counter(retry[1] + " с")}</span>`;
  if (parts.length === 1) return esc(title);
  return `<span class="facts">${parts
    .map((part, i) => {
      const field = part.match(/^(код|попытка) (.+)$/i);
      if (field) return `<span>${esc(field[1])}${counter(field[2])}</span>`;
      const tokens = part.match(/^(\d+) (входящих|исходящих)$/);
      if (tokens)
        return fact(
          tokens[2] === "входящих" ? "arrow-down" : "arrow-up",
          tokens[2],
          tokens[1],
        );
      if (
        part.startsWith("лимит до ") &&
        Number.isFinite(Date.parse(part.slice(9)))
      )
        return `<span>Лимит</span>${dateTime(Date.parse(part.slice(9)))}`;
      if (parts.at(-1).startsWith("попытка ") && i >= modelIndex)
        return i === modelIndex ? modelFacts(part) : modelFacts("", part);
      return `<span>${esc(part)}</span>`;
    })
    .join("")}</span>`;
}
function eventRow(row) {
  const symbol =
    {
      command: "terminal",
      output: "check",
      file: "file-code",
      error: "circle-alert",
      message: "message-square",
      usage: "chart-no-axes-column",
      plan: "list-todo",
      search: "search",
    }[row.kind] || "circle";
  return `<li class="${esc(row.kind || "step")}${row.title === "Корректировка" ? " edit" : / · лимит до |^Повтор через /.test(row.title) ? " problem" : ""}">${icon(symbol)}<div><div class="event-title">${eventTitle(row.title)}${row.at ? `<time>${eventTime.format(row.at)}</time>` : ""}</div>${eventBody(row)}</div></li>`;
}
function activity(j) {
  if (j.count == null) {
    const events = j.events.filter((e) => !e.startsWith("Корректировка"));
    return events.length
      ? `<details><summary>Ход работы${counter(events.length)}</summary>${events.map(eventTitle).join("\n")}</details>`
      : "";
  }
  const open = expanded.get(j.id) ?? j.status === "running";
  const rows = timeline.get(j.id) || [];
  return `<details data-job="${j.id}" class="activity" ${open ? "open" : ""}><summary>Ход работы${counter(Math.max(j.count, rows.length))}</summary><ol aria-live="polite">${open ? rows.map(eventRow).join("") : ""}</ol></details>`;
}
function appendRows(tail) {
  if (!tail) return;
  const { job, from, rows } = tail;
  const list = timeline.get(job) || [];
  if (from !== list.length) return;
  list.push(...rows);
  timeline.set(job, list);
  const el = $("#j" + job + " .activity");
  if (!el) return;
  el.querySelector("summary span").textContent = list.length;
  if (!el.open) return;
  const area = $(".feed");
  const bottom = area.scrollHeight - area.scrollTop - area.clientHeight < 60;
  const ol = el.querySelector("ol");
  const follow = ol.scrollHeight - ol.scrollTop - ol.clientHeight < 48;
  ol.insertAdjacentHTML("beforeend", rows.map(eventRow).join(""));
  if (follow) ol.scrollTop = ol.scrollHeight;
  if (bottom && current?.id === job) area.scrollTop = area.scrollHeight;
}
document.addEventListener(
  "toggle",
  async ({ target: el }) => {
    const id = el.dataset.job;
    if (!id || !el.isConnected) return;
    expanded.set(id, el.open);
    if (!el.open) return;
    const list = timeline.get(id) || [];
    const ol = el.querySelector("ol");
    if (!ol.children.length) {
      ol.innerHTML = list.map(eventRow).join("");
      ol.scrollTop = ol.scrollHeight;
    }
    const job = p.jobs.find((j) => j.id === id);
    if (job && list.length < job.count) {
      try {
        const { tail } = await api("activity", {
          watch: id,
          from: list.length,
        });
        appendRows(tail);
      } catch (e) {
        warn(e);
      }
    }
    if (el.open && el.querySelector("summary") === document.activeElement)
      el.scrollIntoView({ block: "nearest" });
  },
  true,
);

function answer(j) {
  if (j.status !== "failed" && !j.retryAt)
    return formatted(j.answer) + media(j.answer);
  const raw = j.answer.trim();
  if (raw && j.notices?.at(-1)?.reason === raw) return "";
  const reason = /exec runtime was replaced/i.test(raw)
    ? "Среда выполнения Codex перезапустилась во время команды."
    : /CLI недоступен/i.test(raw)
      ? "Прервалась связь с CLI."
      : raw.length > 240
        ? "Агент прервал работу."
        : raw;
  return (
    eventTitle(reason) +
    (reason !== raw
      ? `<details class="diagnostic"><summary>Подробности</summary><pre>${esc(raw)}</pre></details>`
      : "")
  );
}
function jobAgent(j) {
  return j.reviewing
    ? fact("scan-eye", "Рецензент", agent(j.reviewer)?.name || "Ревью")
    : esc(j.agent || agent(j.target)?.name || "Авто");
}
function alertRow(n) {
  const title = {
    limit: "Квота исчерпана",
    switch: n.limited ? "Смена агента из-за лимита" : "Смена агента",
    resume: n.limited
      ? "Квота доступна, работа продолжена"
      : "Повторный запуск",
    problem: "Проблема агента",
    budget: "Достигнут порог расхода",
    pause: "Агент на паузе",
  }[n.type];
  const symbol =
    n.type === "switch"
      ? "arrow-right-left"
      : n.type === "resume"
        ? "rotate-ccw"
        : "triangle-alert";
  return `<div class="notice">${icon(symbol)}<div><div class="notice-title"><b>${esc(title)}</b><time>${eventTime.format(n.at)}</time></div>
    <div class="facts">${n.from ? `<span>${esc(n.from)}</span>${icon("arrow-right")}` : ""}<strong>${esc(n.name)}</strong>${modelFacts(n.model, n.effort)}</div>
    ${n.reason ? `<div class="cause">${eventTitle(n.reason)}</div>` : ""}
  </div></div>`;
}
function notices(j) {
  const rows = j.notices || [];
  const wait = j.status === "queued" && (j.quotaWait || j.blocked);
  if (!rows.length && !wait) return "";
  return `<div class="notices" role="status">${rows.length > 3 ? `<details><summary>Предыдущие события${counter(rows.length - 2)}</summary>${rows.slice(0, -2).map(alertRow).join("")}</details>` : ""}
    ${rows
      .slice(rows.length > 3 ? -2 : 0)
      .map(alertRow)
      .join("")}
    ${wait ? `<div class="notice">${icon("clock")}<div class="facts"><b>${j.reviewing ? "Ожидаем рецензента" : j.blocked === "incompatible" ? "Нет подходящей модели" : j.blocked === "paused" ? "Нет активных исполнителей" : j.blocked === "quota" ? "Ожидаем доступную квоту" : "Ожидаем свободного агента"}</b>${j.waitUntil ? dateTime(j.waitUntil) : ""}</div></div>` : ""}
  </div>`;
}
function message(j) {
  const a = agent(j.reviewing ? j.reviewer : j.author || j.worker);
  return `<section id="j${j.id}"><div class="user">${esc(j.text)}${media(j.text)}</div><small class="right">${time(j.time)}</small>
 ${j.events
   .filter((x) => x.startsWith("Корректировка"))
   .map((x) => {
     const text = x.replace(/^Корректировка(?: · |: )/, "");
     return `<div class="user correction" role="group" aria-label="Корректировка">${icon("corner-up-left")}<div>${esc(text)}${media(text)}</div></div>`;
   })
   .join("")}
 <header>${bot((a || agent(j.target))?.type)}<b>${jobAgent(j)}</b><small class="${j.status}">${j.retryAt ? fact("timer-reset", "Повтор", eventTime.format(j.retryAt)) : icon(statusIcon[j.status]) + statuses[j.status]}</small><div class="grow"></div>${j.retryAt ? button("retry", "rotate-ccw", "", "Повторить сейчас", j.id) : ""}${pending(j) ? button("cancel", "square", "", "Остановить", j.id) : j.status !== "done" ? button("retry", "rotate-ccw", "Продолжить", "Продолжить задачу", j.id) : ""}</header>
 <div class="meta facts">${modelFacts(j.usedModel || j.model, j.usedEffort ?? j.effort)}${!j.reviewing && j.reviewer ? fact("scan-eye", "Рецензент", agent(j.reviewer)?.name) : ""}</div>
 ${j.verdict ? `<details class="verdict"><summary>${j.verdict.startsWith("APPROVE:") ? "Ревью пройдено" : "Запрошены исправления"}</summary>${esc(j.verdict.replace(/^[A-Z]+:\s*/, ""))}</details>` : ""}
 ${activity(j)}
 ${notices(j)}
 <div class="answer${j.status === "failed" || j.retryAt ? " problem" : ""}">${answer(j)}</div>
 ${j.status === "question" ? button("correct", "reply", "Ответить") : ""}</section>`;
}
async function upload(file) {
  const project = p.id;
  const dest = browser.open ? folder : ".";
  const data = await new Promise((ok, no) => {
    const reader = new FileReader();
    reader.onload = () => ok(reader.result.split(",")[1]);
    reader.onerror = no;
    reader.readAsDataURL(file);
  });
  await api("upload", { project, data, name: dest + "/" + file.name });
  if (p.id !== project || !$("#draft")) return;
  if (browser.open) return explore(folder);
  $("#draft").value += " " + file.name + " ";
  $("#draft").focus();
}
function confirmPause(id, project) {
  const active = state.projects.find(
    (x) =>
      (!project || x.id === project) &&
      x.jobs.some((j) => j.worker === id && j.status === "running"),
  );
  return (
    !active ||
    confirm(
      `Приостановить агента? Контейнер «${active.name}» перезапустится, включая консоль. Задача вернётся в очередь.`,
    )
  );
}
async function click(op, id) {
  const draft = $("#draft");
  let result;
  if (
    recording &&
    [
      "projects",
      "agents",
      "open",
      "new",
      "add",
      "lock",
      "send",
      "parallel",
    ].includes(op)
  )
    throw Error("Сначала завершите запись");
  const projectById = state.projects.find((x) => x.id === id);
  switch (op) {
    case "manage":
      return manage(projectById);
    case "deleteProject":
      return popup(
        "Удалить проект?",
        projectId(projectById) +
          `<p>Будут удалены контейнер, файлы и чат. Введите название проекта для подтверждения.</p><b>${esc(projectById.name)}</b>` +
          field("confirm", "Название"),
        "deleteProject",
        "Удалить навсегда",
      );
    case "budget": {
      const a = agent(id);
      return popup(
        "Порог расхода",
        `<input type="hidden" name="agent" value="${a.id}"><label>${esc(a.name)}<input type="number" min="1" max="100" step="1" required name="cap" value="${a.cap || 100}"></label>
      <p class="hint">Процент использованной квоты в каждом окне. При 80% останется около 20% для вас. Учитывается весь аккаунт. Между замерами возможен перерасход. При достижении порога активный контейнер перезапустится.</p>
      ${a.type !== "codex" ? '<p class="hint">Порог действует только при наличии данных от провайдера.</p>' : ""}`,
        "budget",
      );
    }
    case "routing":
      return routing(projectById);
    case "earlier":
    case "later": {
      const node = modal
        .querySelector(`[data-op="${op}"][data-id="${id}"]`)
        .closest(".route-node");
      if (op === "earlier") node.previousElementSibling?.before(node);
      else node.nextElementSibling?.after(node);
      return;
    }
    case "pauseProject":
    case "resumeProject": {
      const form = modal.querySelector("form");
      const project = form.elements.project.value;
      if (op === "pauseProject" && !confirmPause(id, project)) return;
      const response = await api(
        "pauseProject",
        { agent: id, project, paused: op === "pauseProject" },
        true,
      );
      applyState(response.state);
      const a = agent(id);
      const node = form.querySelector(`[data-op="${op}"][data-id="${id}"]`);
      const updated = state.projects.find((x) => x.id === project);
      node.closest(".route-node").querySelector("small").innerHTML =
        routeStatus(updated, a);
      node.outerHTML = pauseButton(updated, id);
      return;
    }
    case "parallel": {
      const name = projectById.name.slice(0, 43) + " (копия)";
      return popup(
        "Параллельная задача",
        projectId(projectById) +
          field("name", "Новая копия проекта", name) +
          `<label>Исполнитель<select name="agent"><option value="">Авто</option>${state.agents
            .filter((a) => eligible(projectById, a))
            .map((a) => `<option value="${a.id}">${esc(a.name)}</option>`)
            .join("")}</select></label>
        <label>Задача<textarea name="text" required rows="4" maxlength="16000">${esc(mode === "task" && draft && p === projectById ? draft.value : "")}</textarea></label>
        <p class="hint">Отдельный контейнер и чат. Копируются файлы и правила без ключа GitHub. Изменения останутся в копии.</p>`,
        "parallel",
        "Скопировать и запустить",
      );
    }
    case "theme":
      localStorage.setItem(
        "theme",
        document.documentElement.dataset.theme === "dark" ? "light" : "dark",
      );
      applyTheme();
      return;
    case "menu":
      document.body.classList.toggle("menu");
      return;
    case "panel":
    case "hide":
      document.body.classList.toggle("panel");
      return;
    case "close":
      modal.close();
      return;
    case "lock":
      await api("logout");
      location.reload();
      return;
    case "open":
      p = state.projects.find((x) => x.id === id);
      side = "queue";
      mode = "task";
      view = "chat";
      if (draft) draft.value = "";
      break;
    case "agents":
      api("prepareLogin").catch(() => {});
      view = op;
      break;
    case "projects":
      view = op;
      break;
    case "queue":
      return;
    case "terminal":
      return openTerminal(id);
    case "git":
      historyTab = false;
      return openGit();
    case "gitRefresh":
      return openGit(repo);
    case "changes":
    case "history":
      historyTab = op === "history";
      return renderGit();
    case "commit":
    case "diff":
      return patch(op, id);
    case "files":
      return explore(".");
    case "dir":
      return explore(id);
    case "reload":
      return explore(folder);
    case "back":
      browser.close();
      return;
    case "tiles":
      tiles = !tiles;
      return paint();
    case "sort":
      reverse = sort === id && !reverse;
      sort = id;
      return paint();
    case "jump":
      $("#j" + id).scrollIntoView();
      if (innerWidth < 1000) document.body.classList.remove("panel");
      return;
    case "task":
    case "correct":
      mode = op;
      correction = current;
      render();
      $("#draft").focus();
      return;
    case "send": {
      if (sending || !draft.value.trim()) return;
      if (mode === "expired") throw Error("Выберите режим отправки");
      if (
        mode === "task" &&
        ($("#target").selectedOptions[0]?.disabled ||
          $("#effort").selectedOptions[0]?.disabled)
      )
        throw Error("Выберите доступного агента и уровень рассуждений");
      const text = draft.value;
      const project = p.id;
      sending = true;
      syncId++;
      try {
        result = await api(
          mode,
          {
            text,
            agent: $("#target").value,
            model: $("#model").value,
            effort: $("#target").value ? $("#effort").value : undefined,
            job: correction?.id,
          },
          true,
        );
        if (p?.id === project && $("#draft")?.value === text) {
          $("#draft").value = "";
          mode = "task";
        }
      } finally {
        sending = false;
      }
      break;
    }
    case "new":
      if (modal.open) modal.close();
      return popup(
        "Новый проект",
        field("name", "Название проекта"),
        "project",
        "Создать проект",
      );
    case "configure":
      return configure(agent(id));
    case "catalog": {
      const form = modal.querySelector("form");
      const data = id
        ? await api("catalog", {
            agent: id,
          })
        : await api("previewModels", Object.fromEntries(new FormData(form)));
      if (!form.isConnected) return;
      if (id) {
        const updated = {
          ...agent(id),
          ...data,
          model: form.elements.model.value,
          effort: form.elements.effort.value,
        };
        $("#default-picker").innerHTML = defaultPicker(updated);
        bindDefault(updated);
        if (data.quota) $("#quota").innerHTML = limits(updated);
        return;
      }
      $("#models").innerHTML = modelList(data);
      $("#catalog").innerHTML = data.models.length
        ? '<label>Каталог<select><option value="">Выберите модель</option>' +
          modelList(data) +
          "</select></label>"
        : "<small>Каталог пуст. Введите ID вручную.</small>";
      $("#catalog").onchange = (e) => {
        if (e.target.value) form.elements.model.value = e.target.value;
      };

      return;
    }
    case "settings": {
      const p = projectById;
      popup(
        "Правила и ревью",
        projectId(p) +
          `<label>Постоянные инструкции<textarea name="rules" rows="6">${esc(p.rules)}</textarea></label>` +
          field(
            "test",
            "Команда проверки после ответа",
            p.test,
            "text",
            false,
          ) +
          `<label>Рецензент<select name="reviewer"><option value="">Без ревью</option>${state.agents.map((a) => `<option value="${a.id}" ${a.id === p.reviewer ? "selected" : ""} ${a.enabled && a.connected !== false ? "" : "disabled"}>${esc(a.name)}</option>`).join("")}</select></label><div class="facts" id="review-model"></div><p class="hint">Рецензент увидит изменённые файлы и расходует квоту.</p>`,
        "settings",
      );
      const reviewer = modal.querySelector("[name=reviewer]");
      reviewer.onchange = () => {
        const a = agent(reviewer.value);
        $("#review-model").innerHTML = a
          ? modelFacts(a.model || a.defaultModel || a.type, a.effort)
          : "";
      };
      return reviewer.onchange();
    }
    case "github": {
      popup(
        "GitHub",
        (p.githubLogin ? fact("user", "Аккаунт", "@" + p.githubLogin) : "") +
          `<p>${p.legacyGithub ? "Старый токен мог сохраниться на диске контейнера. Отзовите его перед заменой. " : ""}Токен доступен всем агентам проекта.</p>` +
          (state.githubEnvAvailable
            ? '<label>Источник<select name="source"><option value="env">GITHUB_TOKEN сервера</option><option value="manual">Ввести вручную</option></select></label>'
            : "") +
          field("key", "Токен GitHub", "", "password"),
        "github",
        p.github ? "Заменить" : "Подключить",
      );
      const { source, key } = modal.querySelector("form").elements;
      key.autocomplete = "off";
      if (source) {
        source.onchange = () => {
          key.disabled = source.value === "env";
          key.parentElement.hidden = key.disabled;
        };
        source.onchange();
      }
      return;
    }
    case "add":
      popup(
        "Добавить агента",
        field("name", "Имя") +
          '<label>Подключение<select name="type"><option value="api">OpenAI-совместимый API</option><option value="codex">Codex CLI</option><option value="claude">Claude Code</option></select></label>' +
          '<label>Модель<input name="model" list="models" placeholder="Выберите или введите ID"></label><datalist id="models"></datalist>' +
          '<div id="api">' +
          field(
            "url",
            "Адрес API",
            "https://api.openai.com/v1/chat/completions",
            "url",
          ) +
          field("key", "Ключ API", "", "password", false) +
          button("catalog", "refresh-cw", "Загрузить модели") +
          '</div><div id="catalog"></div>',
        "agent",
        "Добавить",
      );
      $("[name=type]").onchange = (e) => {
        const type = e.target.value;
        $("#api").hidden = type !== "api";
        $("[name=model]").value = "";
        $("#catalog").innerHTML = "";
        $("#models").innerHTML =
          type === "claude"
            ? modelList({ models: ["sonnet", "opus", "haiku"] })
            : "";
      };
      return;
    case "access":
      return openTerminal(".", null, agent(id));
    case "toggle":
      if (agent(id).enabled && !confirmPause(id)) return;
      result = await api(op, { agent: id }, true);
      break;
    case "retry":
    case "cancel":
      result = await api(op, { job: id }, true);
      break;
    case "upload":
      $("#file").click();
      return;
    case "voice": {
      if (recording) {
        recording.stop();
        recording = null;
        break;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = (recording = new MediaRecorder(stream));
      r.ondataavailable = (e) =>
        upload(
          new File(
            [e.data],
            "voice-" +
              Date.now() +
              (e.data.type.includes("mp4") ? ".mp4" : ".webm"),
          ),
        ).catch(warn);
      r.onstop = () => stream.getTracks().forEach((t) => t.stop());
      r.start();
      break;
    }
    case "screen":
    case "file": {
      if (op === "screen") id = "Экран.png";
      const raw = atob(await api(op, { name: id })),
        ext = id.split(".").pop().toLowerCase();
      const type = {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        webp: "image/webp",
        webm: "audio/webm",
        mp4: "audio/mp4",
        wav: "audio/wav",
        mp3: "audio/mpeg",
      }[ext];
      const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0));
      modal.className = "preview";
      if (preview) URL.revokeObjectURL(preview);
      preview = URL.createObjectURL(
        new Blob([bytes], { type: type || "application/octet-stream" }),
      );
      popup(
        esc(op === "screen" ? id : id.slice(2)),
        (type?.startsWith("image")
          ? `<img alt="Просмотр" src="${preview}">`
          : type
            ? `<audio controls src="${preview}"></audio>`
            : `<pre>${esc(new TextDecoder().decode(bytes.slice(0, 60000)))}</pre>`) +
          `<a href="${preview}" download="${esc(id.split("/").pop())}">Скачать</a>`,
      );
      return;
    }
  }
  if (innerWidth < 760) document.body.classList.remove("menu");
  if (result?.state) applyState(result.state);
  else render();
}
document.onclick = (e) => {
  const b = e.target.closest("[data-op]");
  if (b) {
    b.disabled = true;
    click(b.dataset.op, b.dataset.id)
      .catch(warn)
      .finally(() => (b.disabled = false));
  }
};
document.oninput = (e) => {
  if (e.target.id === "search")
    for (const el of browser.querySelectorAll("button.row"))
      el.hidden = !el.textContent
        .toLowerCase()
        .includes(e.target.value.toLowerCase());
};
document.onchange = (e) => {
  if (e.target.id === "effort") {
    const target = $("#target");
    const id = target.value || target.options[1].value;
    rememberChoice({
      agent: id,
      model:
        $("#model").value || agent(id).model || agent(id).defaultModel || "",
      effort: e.target.value,
    });
  }
  if (e.target.id === "target" || e.target.id === "model") {
    const option = $("#model").selectedOptions[0];
    const model = e.target.id === "model" ? option.value : "";
    const id =
      $("#target").value || (model && option.parentElement.dataset.agent) || "";
    const old = choiceForProject();
    const catalog = agent(id)?.efforts;
    const levels = (catalog?.[model] || catalog?.["*"])?.levels;
    const effort =
      model && old?.agent === id && levels?.includes(old.effort)
        ? old.effort
        : undefined;
    rememberChoice({ agent: id, model, effort });
  }
  if (e.target.id === "file" && e.target.files[0])
    upload(e.target.files[0]).catch(warn);
};
document.onkeydown = (e) => {
  if (
    e.target.id === "draft" &&
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.isComposing
  ) {
    e.preventDefault();
    $("[data-op=send]").click();
  }
};
modal.onclose = () => (modal.className = "");
modal.oncancel = (e) => {
  if (modal.querySelector("[name=password]")) e.preventDefault();
};
async function poll() {
  try {
    if (
      !document.hidden &&
      !modal.open &&
      !browser.open &&
      !$(".shell[open]") &&
      !sending
    )
      await sync();
  } catch (e) {
    if (!modal.open) warn(e);
  } finally {
    setTimeout(poll, view === "chat" && current ? 900 : 2300);
  }
}
poll();
