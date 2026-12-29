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
  '<strong class="brand"><img src="/logo.png" width="32" height="32" alt="">Allworker</strong>';
// The UUID already contains random bytes. Reuse them so every client draws the same face.
function avatar(a) {
  if (!a) return icon("bot");
  const [color, ears, eyes, tilt] = a.id
    .slice(0, 8)
    .padEnd(8, "0")
    .match(/../g)
    .map((x) => parseInt(x, 16) || 0);
  const [sky, shell, light] = [
    ["#ffe4a8", "#ef8641", "#fff3cc"],
    ["#a6e3ff", "#3f8edd", "#d0fcff"],
    ["#ffcad6", "#df5995", "#ffe4ee"],
    ["#97e6d3", "#2caa90", "#b6fff1"],
    ["#ffd1b2", "#f46c55", "#fff2ac"],
    ["#d9ee95", "#7db447", "#ecffac"],
    ["#d5c7ff", "#8866d9", "#f6e5ff"],
  ][color % 7];
  const top = [
    '<path d="M24 17V8" stroke="#262641" stroke-width="2"/><circle cx="24" cy="8" r="3"/>',
    '<path d="M9 22V7Q10 5 21 15H27Q38 5 39 7V22Z"/>',
    '<rect x="5" y="19" width="38" height="12" rx="5"/><rect x="18" y="8" width="12" height="9" rx="4"/>',
    '<path d="M15 16Q6 1 16 6L23 15M33 16Q42 1 32 6L25 15"/>',
  ][ears % 4];
  const gaze = [
    "M18 22v5m12-5v5",
    "M15 26q3-7 6 0m6 0q3-7 6 0",
    "M18 22v5m10-2h5",
    "M17 24h2m10 0h2",
  ][eyes % 4];
  return `<svg class="bot" viewBox="0 0 48 48" aria-hidden="true" fill="${shell}">
    <circle cx="24" cy="24" r="24" fill="${sky}"/>
    <rect x="10" y="36" width="28" height="22" rx="11"/>
    <g transform="rotate(${(tilt % 21) - 10} 24 24)">${top}
      <rect x="8" y="12" width="32" height="26" rx="${8 + (eyes % 6)}" fill="#fffcf6"/>
      <rect x="11" y="17" width="26" height="16" rx="${5 + (ears % 4)}" fill="#23253c"/>
      <path d="${gaze}" stroke="${light}" stroke-width="3.3" stroke-linecap="round"/>
      <path d="M22 28q2 2 4 0" fill="none" stroke="${light}" stroke-width="1.5" stroke-linecap="round"/>
    </g></svg>`;
}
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
function githubIdentity() {
  const avatar = state.githubAvatar || p?.githubAvatar;
  const login = state.githubLogin || p?.githubLogin;
  return (
    (avatar
      ? `<img class="github-avatar" alt="" referrerpolicy="no-referrer" src="${esc(avatar)}">`
      : icon("key-round")) +
    `<span>${login ? "@" + esc(login) : "GitHub"}</span>`
  );
}
const githubButton = () =>
  `<button type="button" data-op="github" title="GitHub">${githubIdentity()}</button>`;
function githubDialog() {
  const failures = state.projects.filter((x) => x.githubError);
  popup(
    "GitHub",
    `<div class="agent-name">${githubIdentity()}</div>
    ${failures.map((x) => `<p class="problem">${esc(x.name)} — ${esc(x.githubError)}</p>`).join("")}
    <p class="hint">Доступ для всех проектов и их копий.</p>${button("githubWeb", "external-link", state.githubLogin ? "Сменить аккаунт" : "Войти через GitHub")}${button("githubToken", "key-round", "Подключить токен")}`,
  );
}
async function githubWeb() {
  popup(
    "Вход в GitHub",
    `<div id="device">${icon("loader")} Получаем код…</div>`,
  );
  const el = $("#device");
  let start = true;
  while (modal.open && el.isConnected) {
    const { state: next, code } = await api("githubDevice", { start }, true);
    if (next) {
      applyState(next);
      if (el.isConnected && modal.open) githubDialog();
      return;
    }
    start = false;
    if (code && !el.querySelector("code"))
      el.innerHTML = `<code>${esc(code)}</code>${button("copyCode", "copy", "", "Скопировать код")}<a href="https://github.com/login/device" target="_blank" rel="noopener noreferrer">github.com/login/device ${icon("external-link")}</a>`;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
async function openGit(path) {
  if (path === undefined) {
    repos = await api("repos");
    if (!repos.length)
      return popup(
        "Git",
        "<p>В проекте ещё нет репозиториев. Попросите агента выполнить git init или клонировать репозиторий в /work.</p>" +
          githubButton(),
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
  browser.innerHTML = `<header>${button("back", "arrow-left", "К чату")}<div class="grow"></div>${consoleButton(repo)}${button("gitRefresh", "refresh-cw", "", "Обновить")}${githubButton()}</header>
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

let panes = [],
  selected = "",
  correction,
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
const drafts = new Map();
const threadId = (j) => j.thread || j.id;
const owner = (id) =>
  state.projects.find((x) => x.jobs.some((j) => j.id === id));
const root = (x) => state.projects.find((y) => y.id === x?.parent) || x;
const group = (x) => state.projects.filter((y) => root(y) === root(x));
const roots = () => state.projects.filter((x) => root(x) === x);
function threads(project) {
  const all = new Map();
  for (const workspace of group(project))
    for (const job of workspace.jobs) {
      const id = threadId(job);
      if (!all.has(id)) all.set(id, { id, workspace, jobs: [] });
      all.get(id).jobs.push(job);
    }
  return all;
}
function selectChat(ids, id, workspace = owner(id) || root(p)) {
  if (recording || sending)
    throw Error("Дождитесь окончания записи или отправки");
  const draft = $("#draft");
  if (draft) {
    if (draft.value)
      drafts.set(draft.dataset.chat, { text: draft.value, mode, correction });
    else drafts.delete(draft.dataset.chat);
  }
  panes = ids;
  selected = id;
  p = workspace;
  const saved = drafts.get(id || p?.id);
  mode = saved?.mode || "task";
  correction = saved?.correction;
  if (draft) draft.value = saved?.text || "";
  document.body.classList.remove("panel");
}
function splitWith(id, workspace = p) {
  const first =
    selected ||
    threadId(workspace.jobs.find(pending) || workspace.jobs.at(-1) || {});
  if (panes.includes(id) && panes.length === 2) selectChat(panes, id);
  else if (first && first !== id) selectChat([first, id], id);
  else {
    const other = [...threads(workspace).keys()]
      .reverse()
      .find((x) => x !== id);
    selectChat(other ? [id, other] : [id], id);
  }
}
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
    localStorage.removeItem("push");
    browser.close();
    if (isAndroid) prompt("aw:login");
    else login((await r.json()).named);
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
    if (["editTask", "deleteTask", "effort"].includes(op))
      b.version = Number(b.version);
    if (op === "configure") b.caps = sliderValues(f);
    if (op === "parallel") b.omitCaches = f.elements.omitCaches.checked;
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
      if (op === "deleteTask" && panes.includes(b.job)) {
        const next = owner(b.job).jobs.find((x) => x.thread === b.job)?.id;
        panes = panes.flatMap((id) =>
          id !== b.job ? [id] : next ? [next] : [],
        );
        if (selected === b.job) selected = next || panes[0] || "";
      }
      if (op === "deleteProject") {
        localStorage.removeItem("choice:" + b.project);
        const deleted = state.projects.find((x) => x.id === b.project);
        if (deleted?.parent) selectChat([], "", root(deleted));
        else {
          view = "projects";
          selectChat([], "", null);
        }
      }
      if (op === "project" || op === "parallel") {
        view = "chat";
        side = "queue";
        state = result.state;
        if (op === "parallel") {
          if ($("#draft")?.value === b.text && mode === "task")
            $("#draft").value = "";
          const source = state.projects.find((x) => x.id === b.project);
          if (root(source)?.id !== root(p)?.id) selectChat([], "", source);
          splitWith(result.thread, source);
        } else
          selectChat(
            [],
            "",
            state.projects.find((x) => x.id === result.id),
          );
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
        githubDialog();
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
const isAndroid = navigator.userAgent.endsWith(" Allworker/1");
let androidPush = isAndroid && prompt("aw:enabled") === "true";
let audioContext;
function unlockSound() {
  if (!window.AudioContext || localStorage.getItem("mute")) return;
  audioContext ??= new AudioContext();
  if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
}
document.addEventListener("pointerdown", unlockSound);
document.addEventListener("keydown", unlockSound);
function chime(status) {
  const ctx = audioContext;
  if (!ctx || ctx.state !== "running" || localStorage.getItem("mute")) return;
  const tone = ctx.createOscillator(),
    gain = ctx.createGain(),
    now = ctx.currentTime;
  tone.frequency.setValueAtTime(status === "failed" ? 410 : 590, now);
  tone.frequency.exponentialRampToValueAtTime(
    status === "done" ? 880 : status === "failed" ? 275 : 740,
    now + 0.12,
  );
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(0.055, now + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
  tone.connect(gain).connect(ctx.destination);
  tone.start(now);
  tone.stop(now + 0.34);
}
function updateState(next) {
  const before = new Map(
    state.projects.flatMap((x) => x.jobs.map((j) => [j.id, j.status])),
  );
  state = next;
  if (document.hidden || !document.hasFocus()) return;
  for (const x of next.projects)
    for (const j of x.jobs) {
      if (
        ["done", "failed", "question"].includes(j.status) &&
        before.has(j.id) &&
        before.get(j.id) !== j.status
      )
        return chime(j.status);
    }
}
function signals() {
  const muted = localStorage.getItem("mute");
  const push = isAndroid
    ? androidPush
    : localStorage.getItem("push") &&
      window.Notification?.permission === "granted";
  return (
    button(
      "sound",
      muted ? "volume-x" : "volume-2",
      "",
      muted ? "Включить звуки" : "Выключить звуки",
    ) +
    button(
      "push",
      push ? "bell-ring" : "bell-off",
      "",
      push ? "Отключить уведомления" : "Включить уведомления",
    )
  );
}
async function togglePush() {
  if (isAndroid) {
    androidPush = prompt("aw:toggle") === "true";
    return;
  }
  if (!navigator.serviceWorker || !window.PushManager || !window.Notification)
    throw Error(
      "Браузер не поддерживает Push. Откройте панель по HTTPS или с домашнего экрана.",
    );
  if ((await Notification.requestPermission()) !== "granted")
    throw Error("Разрешите уведомления в настройках сайта");
  await navigator.serviceWorker.register("/sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  const old = await pushManager.getSubscription();
  if (localStorage.getItem("push")) {
    await api("push", { subscription: null });
    localStorage.removeItem("push");
    await old?.unsubscribe();
  } else {
    const { publicKey } = await api("push");
    const key = Uint8Array.from(
      atob(publicKey.replaceAll("-", "+").replaceAll("_", "/") + "="),
      (c) => c.charCodeAt(0),
    );
    if (old) await old.unsubscribe();
    const subscription = await pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    await api("push", { subscription });
    localStorage.setItem("push", "on");
  }
}
navigator.serviceWorker?.addEventListener("message", ({ data }) => {
  if (data?.task) {
    location.hash = "task=" + encodeURIComponent(data.task);
  }
});
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#task=")) sync(true).catch(warn);
});
const pending = (j) => ["running", "question", "queued"].includes(j.status);
const timeFormat = new Intl.DateTimeFormat("ru", {
  hour: "2-digit",
  minute: "2-digit",
});
const time = (t) => timeFormat.format(t);
async function sync(force = false) {
  const id = ++syncId;
  const live =
    view === "chat"
      ? group(p).flatMap((x) =>
          x.jobs.filter(
            (j) =>
              j.status === "running" &&
              (panes.length ? panes.includes(threadId(j)) : x === p),
          ),
        )
      : [];
  const cursor = (j) => ({
    project: owner(j.id).id,
    watch: j.id,
    from: timeline.get(j.id)?.length || 0,
  });
  const [next, second] = await Promise.all([
    api("state", {
      ...(live[0] && cursor(live[0])),
      revision: force ? undefined : state.revision,
    }),
    live[1] && api("activity", cursor(live[1])),
  ]);
  if (id !== syncId) return;
  appendRows(next.tail);
  appendRows(second?.tail);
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
  if (next.projects) updateState(next);
  render(force);
}
function applyState(next) {
  syncId++;
  if (!state.revision || next.revision >= state.revision) updateState(next);
  render();
}
function render(force = true) {
  const prev = p?.id || sessionStorage.getItem("project");
  if (!p && prev) {
    const saved = sessionStorage.getItem("chats");
    if (saved) [panes, selected] = JSON.parse(saved);
  }
  p = state.projects.find((x) => x.id === prev) || state.projects[0];
  if (
    location.hash.startsWith("#task=") &&
    !recording &&
    !sending &&
    !modal.open
  ) {
    const id = location.hash.slice(6);
    if (owner(id)) {
      selectChat([id], id);
      view = "chat";
      if (innerWidth <= 760) document.body.classList.remove("menu");
      document.body.classList.remove("panel");
      history.replaceState(null, "", "/");
    }
  }
  if (!p && view === "chat") view = "projects";
  panes = panes.filter((id) => owner(id) && root(owner(id)) === root(p));
  if (!panes.includes(selected)) selected = panes[0] || "";
  p = owner(selected) || root(p);
  if (p) sessionStorage.setItem("project", p.id);
  sessionStorage.setItem("chats", JSON.stringify([panes, selected]));
  document.body.classList.toggle(
    "split",
    view === "chat" && panes.length === 2,
  );
  current = p?.jobs.find(pending);
  if (selected && current && threadId(current) !== selected)
    current = undefined;
  if (mode === "correct" && (!current || current.id !== correction?.id)) {
    warn(Error("Задача изменилась. Выберите режим отправки заново."));
    mode = "expired";
  }
  const openNotices = [
    ...document.querySelectorAll(".notices details[open]"),
  ].map((el) => el.closest("section").id);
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
  const feeds = new Map(
    [...document.querySelectorAll(".feed")].map((el) => [
      el.dataset.chat,
      el.scrollHeight - el.scrollTop - el.clientHeight < 60
        ? Infinity
        : el.scrollTop,
    ]),
  );
  const sidebar = $("aside")?.scrollTop || 0;
  const gridTop = $(".agent-grid")?.scrollTop || 0;
  const projectsTop = $("nav section")?.scrollTop || 0;
  const gitAccount = browser.querySelector('[data-op="github"]');
  if (gitAccount) gitAccount.innerHTML = githubIdentity();
  nav.innerHTML = `<header>${brand}${button("menu", "panel-left", "", "Меню")}</header>
 ${button("projects", "layers", "Все проекты")}${button("agents", "bot", "Агенты")}
 ${state.agents.length ? `<div class="agent-grid" role="group" aria-label="Квоты агентов">${state.agents.map(agentTile).join("")}</div>` : ""}
 ${githubButton()}
 <section><header>Проекты${button("new", "plus", "", "Создать проект")}</header>
 ${roots()
   .map(
     (x, i) =>
       `<button data-op="open" data-id="${x.id}" class="${root(p) === x && view === "chat" ? "selected" : ""}"><span class="folder c${i % 4}">${icon(["box", "orbit", "component", "hexagon"][i % 4])}</span><span>${esc(x.name)}</span>${group(x).some((y) => y.jobs.some((j) => j.status === "running")) ? '<b class="dot"></b>' : ""}</button>`,
   )
   .join("")}</section>
 <footer>${signals()}${themeButton()}${button("lock", "lock-keyhole", "", "Заблокировать")}</footer>`;
  nav.querySelector('[data-op="' + view + '"]')?.classList.add("selected");
  if (gridTop && $(".agent-grid")) $(".agent-grid").scrollTop = gridTop;
  $("nav section").scrollTop = projectsTop;
  main.innerHTML = `<header>${button("menu", "menu", "", "Меню")}${view === "chat" ? `<h1>${esc(root(p).name)}</h1>${button("manage", "settings-2", "", "Настройки проекта", root(p).id)}${button("routing", "workflow", "", "Маршрутизация", root(p).id)}<div class="grow"></div>${button("screen", "monitor", "", "Снимок экрана")}${consoleButton()}${button("git", "git-branch", "Git")}${button("panel", "panel-right", "", "Панель проекта")}` : `<h1>${view === "agents" ? "Агенты" : "Проекты"}</h1><div class="grow"></div>${view === "agents" ? button("add", "plus", "Добавить агента") : button("new", "plus", "Создать проект")}`}</header>${view === "chat" ? chat() : listing()}`;
  if ($("#draft")) {
    for (const id of openNotices) {
      const history = $("#" + id + " .notices details");
      if (history) history.open = true;
    }
    for (const el of document.querySelectorAll(".activity[open]")) {
      const list = el.querySelector("ol");
      const pos = scrolls.get(el.dataset.job);
      list.scrollTop = Number.isFinite(pos) ? pos : list.scrollHeight;
    }
    $("#draft").value = text ?? drafts.get(selected || p.id)?.text ?? "";
    taskModel();
    if (focus) {
      $("#draft").focus();
      $("#draft").setSelectionRange(draft.selectionStart, draft.selectionEnd);
    }
    for (const feed of document.querySelectorAll(".feed")) {
      const pos = feeds.get(feed.dataset.chat);
      feed.scrollTop = Number.isFinite(pos) ? pos : feed.scrollHeight;
    }
    $("aside").scrollTop = sidebar;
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
function sliderValues(f) {
  return Object.fromEntries(
    [...f.querySelectorAll("input[data-window]")].map((el) => [
      el.dataset.window,
      Number(el.value),
    ]),
  );
}
function windowLabel(w) {
  const labels = {
    five_hour: "5 часов",
    seven_day: "7 дней",
    seven_day_opus: "Opus",
    seven_day_sonnet: "Sonnet",
    tokens: "Токены",
    requests: "Запросы",
    "project-tokens": "Токены проекта",
  };
  const duration =
    w.minutes === 300
      ? "5 часов"
      : w.minutes === 10080 || w.unit.startsWith("seven_day_")
        ? "7 дней"
        : w.minutes === 1440
          ? "24 часа"
          : w.minutes
            ? w.minutes + " мин"
            : "";
  const title = w.unit === "codex" && duration ? "" : labels[w.unit] || w.unit;
  return { title, duration };
}
function usedPercent(w) {
  return (
    w.used ??
    (w.limit > 0 && w.remaining != null
      ? (100 * (w.limit - w.remaining)) / w.limit
      : null)
  );
}
function agentTile(a) {
  const windows = a.connected ? a.quota?.windows || [] : [];
  const short =
    windows.find(
      (w) =>
        w.unit === "five_hour" || (w.unit === "codex" && w.minutes === 300),
    ) || windows.find((w) => w.minutes === 300);
  const week =
    windows.find(
      (w) =>
        w.unit === "seven_day" || (w.unit === "codex" && w.minutes === 10080),
    ) ||
    windows.find((w) => w.minutes === 10080 || w.unit.startsWith("seven_day_"));
  const pair = short || week ? [short, week] : [windows[0], windows[1]];
  const status = !a.connected
    ? "Нет подключения"
    : !a.enabled
      ? "На паузе"
      : a.capped && !a.quotaError
        ? "Порог расхода"
        : a.until > Date.now()
          ? "Лимит исчерпан"
          : "";
  const info = [a.name, status, a.quotaError ? "Нет связи с провайдером" : ""];
  const arcs = pair
    .map((w, i) => {
      const d = "M3.3 21 A21 21 0 0 1 44.7 21";
      const value =
        w && !a.quotaError && !(w.reset && w.reset <= Date.now())
          ? usedPercent(w)
          : null;
      const known = Number.isFinite(value);
      const used = known ? Math.min(100, Math.max(0, value)) : 0;
      const { title, duration } = w ? windowLabel(w) : {};
      const label =
        [title, duration].filter(Boolean).join(" ") ||
        (i ? "Нижняя дуга" : "Верхняя дуга");
      const amount = known
        ? used.toLocaleString("ru", { maximumFractionDigits: 1 }) + "%"
        : "";
      info.push(
        known ? `${label} — использовано ${amount}` : `${label} — нет данных`,
      );
      return `<g ${i ? 'transform="translate(0 48) scale(1 -1)"' : ""}>
      <path d="${d}" ${known ? "" : 'stroke-dasharray="1 5"'}/>
      ${used > 0 ? `<path d="${d}" class="${used >= (w.cap ?? 100) ? "spent" : i ? "week" : "short"}" pathLength="100" stroke-dasharray="${used} 100"/>` : ""}
    </g>`;
    })
    .join("");
  const label = esc(info.filter(Boolean).join("\n"));
  return `<button data-op="configure" data-id="${esc(a.id)}" aria-label="${label}" title="${label}">
    ${avatar(a)}<svg class="arcs" viewBox="0 0 48 48" aria-hidden="true">${arcs}</svg>
    ${!a.connected || !a.enabled ? `<span>${icon(!a.connected ? "unplug" : "pause")}</span>` : ""}
  </button>`;
}
function limits(a, edits) {
  const q = a.quota;
  if (!q?.windows.length)
    return a.quotaError
      ? '<small class="problem">Квота недоступна</small>'
      : edits
        ? "<small>Пороги появятся после получения квот.</small>"
        : "";
  return `<div class="limits">${q.windows
    .map((w) => {
      const { title, duration } = windowLabel(w);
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
      const heading = `<div class="metric"><b>${esc(title || duration)}</b>${title && duration ? fact("clock", "Период", duration) : ""}</div>`;
      const cap = edits?.[w.key] ?? w.cap ?? 100;
      if (edits && w.key && Number.isFinite(usedPercent(w))) {
        const used = usedPercent(w);
        return `<div class="slider">
          ${heading}
          <div class="metric"><span>Использовано</span><b>${used.toLocaleString("ru", { maximumFractionDigits: 1 })}%</b></div>
          <div class="metric"><span>Порог</span><output>${cap}%</output></div>
          <input type="range" min="1" max="100" step="1" value="${cap}" data-window="${esc(w.key)}" aria-label="${esc([title, duration].filter(Boolean).join(" "))}" aria-valuetext="${cap}%">
        </div>`;
      }
      return `<div>
      ${heading}
      ${cap < 100 ? fact("gauge", "Порог расхода", cap + "%") : ""}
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
    "Настройки агента",
    `<input type="hidden" name="agent" value="${a.id}">
 <div class="agent-name">${avatar(a)}<b>${esc(a.name)}</b></div>
 <div id="default-picker">${defaultPicker(a)}</div>
 ${a.type !== "claude" && a.connected !== false ? button("catalog", "refresh-cw", a.type === "codex" ? "Обновить модели и квоты" : "Загрузить модели", "Обновить каталог", a.id) : ""}
 <div id="catalog"></div><div id="quota">${limits(a, {})}</div>
 <p class="hint cap-note">Порог учитывает весь аккаунт. Остановка прерывает попытку и перезапускает контейнер. Между замерами возможен перерасход.</p>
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
      ${avatar(a)}<div class="grow"><b>${esc(a.name)}</b><small>${routeStatus(project, a)}</small></div>
      ${button("earlier", "arrow-up", "", "Выше", a.id)}${button("later", "arrow-down", "", "Ниже", a.id)}
      ${pauseButton(project, a.id)}
    </div>`,
        )
        .join("") || "<p>Нет исполнителей</p>"
    }</div>
    <div class="route-end">${icon("arrow-down")}${reviewer ? `<div class="route-node">${icon("scan-eye")}<div class="grow">Ревью от ${esc(reviewer.name)}<small>${routeStatus(project, reviewer)}</small></div>${pauseButton(project, reviewer.id)}</div>` : fact("circle-check", "Выход", "Результат")}</div>
    <label class="exact"><input type="checkbox" name="exact" ${project.exact ? "checked" : ""}>Только та же модель и уровень</label>
    <p class="hint">Выбор в чате важнее порядка. Пауза действует сразу.</p>`,
    "routing",
  );
}
function listing() {
  const agents = view === "agents",
    list = agents ? state.agents : roots();
  if (!list.length)
    return `<article><h2>${agents ? "Подключите первого агента" : "Создайте первый проект"}</h2></article>`;
  return `<article>${list
    .map((a) => {
      if (!agents) {
        const tasks = group(a).flatMap((x) => x.jobs.filter(pending));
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
      return `<section class="connection"><div class="line">${avatar(a)}
      <b>${esc(a.name)}</b><div class="grow"></div>
      ${a.type === "api" ? "" : button("access", a.connected ? "log-in" : "", a.connected ? "" : "Войти", a.connected ? "Войти заново" : "Войти", a.id)}
      ${button("configure", "settings-2", "Настройки", "Настройки агента", a.id)}
      ${button("toggle", a.enabled ? "pause" : "play", "", a.enabled ? "Приостановить" : "Включить", a.id)}
    </div>
    <div class="facts">${modelFacts(a.model || a.defaultModel || (a.type === "api" ? "API" : "CLI"), a.effort)}
      <span class="availability ${job ? "running" : status === "Свободен" ? "done" : limited || !a.connected ? "problem" : ""}">${status}</span>
      ${job ? fact("box", "Проект", job.name) : a.until > Date.now() && !a.quota?.windows.some((w) => w.reset === a.until) ? dateTime(a.until) : ""}
    </div>${limits(a)}</section>`;
    })
    .join("")}</article>`;
}
let ratio = 50;
function resizeChats(value) {
  ratio = Math.max(25, Math.min(75, Math.round(value)));
  main.style.setProperty("--ratio", ratio + "%");
  $(".divider")?.setAttribute("aria-valuenow", ratio);
}
main.onpointerdown = (e) => {
  if (!e.target.matches(".divider")) return;
  const el = e.target;
  el.setPointerCapture(e.pointerId);
  el.onpointermove = (event) => {
    if (!el.hasPointerCapture(event.pointerId)) return;
    const rect = el.parentElement.getBoundingClientRect();
    resizeChats(
      innerWidth <= 760
        ? (100 * (event.clientY - rect.top)) / rect.height
        : (100 * (event.clientX - rect.left)) / rect.width,
    );
  };
};
matchMedia("(max-width:760px)").addEventListener("change", () => {
  if (panes.length === 2 && view === "chat") render(false);
});
function pane(t) {
  const active = t.id === selected;
  const title = t.jobs[0].text.replace(/\s+/g, " ").slice(0, 100);
  return `<section class="pane ${active ? "active" : ""}" data-chat="${t.id}">
    <div class="pane-bar">
      <button data-op="focus" data-id="${t.id}" aria-pressed="${active}" title="${esc(title)}">${icon(t.workspace.parent ? "git-fork" : "message-square")}<span>${esc(title)}</span></button>
      ${t.workspace.parent ? button("deleteProject", "trash-2", "", "Удалить копию", t.workspace.id) : ""}
      ${panes.length === 2 ? button("maximize", "maximize-2", "", "Развернуть чат", t.id) : ""}
      ${button("closePane", "x", "", "Закрыть чат", t.id)}
    </div>
    <div class="feed" data-chat="${t.id}"><article>${t.jobs.map(message).join("")}</article></div>
  </section>`;
}
function queueActions(j) {
  return (
    (j.status === "queued"
      ? button("editTask", "pencil", "", "Изменить задачу", j.id)
      : "") +
    (["queued", "cancelled"].includes(j.status)
      ? button("deleteTask", "trash-2", "", "Удалить задачу", j.id)
      : "")
  );
}
function taskPanel(all) {
  const items = [...all.values()].flatMap((t) => {
    const pendingJobs = t.jobs.filter(pending);
    return (pendingJobs.length ? pendingJobs : [t.jobs.at(-1)]).map((job) => ({
      ...t,
      job,
    }));
  });
  return `<aside><div class="tabs">${button("queue", "list-todo", "Задачи", "Задачи", "", items.filter((t) => pending(t.job)).length)}${button("files", "folder", "Файлы")}${button("hide", "x", "", "Закрыть")}</div>
    ${panes.length ? button("overview", "messages-square", "Общий чат") : ""}
    ${
      ["running", "question", "queued", "failed", "done", "cancelled"]
        .map((s) => {
          const rows = items
            .filter((t) => t.job.status === s)
            .sort((a, b) =>
              s === "queued"
                ? a.job.time - b.job.time
                : b.job.time - a.job.time,
            );
          if (!rows.length) return "";
          return `<h3>${statuses[s]}${counter(rows.length)}</h3>${rows
            .map(
              (
                t,
              ) => `<div class="task-row ${t.id === selected ? "selected" : panes.includes(t.id) ? "visible" : ""}">
        <button class="job ${s}" data-op="jump" data-id="${t.id}" aria-pressed="${selected === t.id}">${icon(statusIcon[s])}<span>${esc((s === "queued" || s === "cancelled" ? t.job : t.jobs[0]).text.slice(0, 95))}<small>${t.workspace.parent ? icon("git-fork") : ""}${jobAgent(t.job)}${t.jobs.length > 1 ? counter(t.jobs.length) : ""}</small></span></button>
        ${queueActions(t.job)}
        ${all.size > 1 && (panes.length < 2 || !panes.includes(t.id)) ? button("split", "columns-2", "", "Открыть рядом", t.id) : ""}
      </div>`,
            )
            .join("")}`;
        })
        .join("") || "<p>Задач пока нет</p>"
    }${group(p)
      .filter((x) => x.parent && !x.jobs.length)
      .map((x) =>
        button(
          "deleteProject",
          "trash-2",
          x.name,
          "Удалить пустую копию",
          x.id,
        ),
      )
      .join("")}</aside>`;
}
function chat() {
  main.dataset.mode = mode;
  main.dataset.side = side;
  const all = threads(p);
  const destination =
    panes.length === 2
      ? (innerWidth <= 760
          ? ["В верхний чат", "В нижний чат"]
          : ["В левый чат", "В правый чат"])[panes.indexOf(selected)]
      : selected
        ? "В этот чат"
        : "Новая задача";
  const feeds = panes.length
    ? panes
        .map((id) => pane(all.get(id)))
        .join(
          `<div class="divider" role="separator" aria-label="Размер чатов" aria-valuenow="${ratio}" aria-valuemin="25" aria-valuemax="75" aria-orientation="${innerWidth <= 760 ? "horizontal" : "vertical"}" tabindex="0"></div>`,
        )
    : `<div class="feed" data-chat="${p.id}"><article>${p.jobs.length ? p.jobs.map(message).join("") : `<h2>С чего начнём?</h2>${state.agents.some((a) => a.connected !== false) ? "" : button("agents", "bot", "Агенты")}`}</article></div>`;
  return `<div class="workspace"><div class="thread"><div class="chat-panes">${feeds}</div>
 <div class="compose"><div class="tabs">${button("task", selected ? "message-square-plus" : "list-plus", destination)}${current ? button("correct", "corner-up-left", "Корректировка") : ""}<div class="grow"></div>${button("parallel", "git-fork", "Параллельно", "Параллельная задача", p.id)}</div>
 ${mode === "correct" ? `<div class="ref">${icon("corner-up-left")}<span>${esc(current.text)}</span></div>` : mode === "expired" ? "<small>Задача завершилась. Выберите режим заново.</small>" : ""}
 <div class="input"><textarea id="draft" data-chat="${selected || p.id}" rows="2" placeholder="${mode === "task" ? (selected ? "Продолжить задачу…" : "Опишите задачу…") : "Что изменить в текущей задаче?"}"></textarea><footer>${button("upload", "paperclip", "", "Загрузить в проект")}<input hidden type="file" id="file">
 <label class="picker">${icon("shuffle")}<select id="target" aria-label="Исполнитель" ${mode === "correct" ? "disabled" : ""}><option value="">${mode === "correct" ? esc(current?.agent || "Авто") : "Авто"}</option>${state.agents
   .filter((a) => eligible(p, a))
   .map((a) => `<option value="${a.id}">${esc(a.name)}</option>`)
   .join(
     "",
   )}</select></label><select id="model" aria-label="Модель задачи"></select><label class="picker reasoning" hidden title="Уровень рассуждений">${icon("brain")}<select id="effort" aria-label="Уровень рассуждений"></select></label><div class="grow"></div>${button("voice", recording ? "square" : "mic", "", "Голосовая запись")}${button("send", "arrow-up", "", "Отправить")}</footer></div></div></div>
 ${taskPanel(all)}</div>`;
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
const isOpen = (j) => expanded.get(j.id) ?? j.status === "running";
const latestMessage = (rows) =>
  rows?.findLast(
    (r) => r.kind === "message" && r.title !== "Корректировка" && r.body,
  )?.body || "";
const historyStart = new Map();
function historyRows(id, list) {
  const start = historyStart.get(id) ?? Math.max(0, list.length - 160);
  if (list.length) historyStart.set(id, start);
  return (
    (start
      ? `<li class="earlier">${button("olderEvents", "chevrons-up", "Показать ещё", "Предыдущие события", id, start)}</li>`
      : "") + list.slice(start).map(eventRow).join("")
  );
}
function activity(j) {
  if (j.count == null) {
    const events = j.events.filter((e) => !e.startsWith("Корректировка"));
    return events.length
      ? `<details><summary>Ход работы${counter(events.length)}</summary>${events.map(eventTitle).join("\n")}</details>`
      : "";
  }
  const open = isOpen(j);
  const rows = timeline.get(j.id) || [];
  return `<details data-job="${j.id}" class="activity" ${open ? "open" : ""}><summary hidden>Ход работы</summary><ol aria-live="polite">${open ? historyRows(j.id, rows) : ""}</ol></details>`;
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
  const section = el.closest("section");
  section.querySelector(".history-toggle .count").textContent = list.length;
  const preview = section.querySelector(".latest");
  const latest = latestMessage(rows);
  if (preview && latest) preview.textContent = latest;
  if (!el.open) return;
  const area = el.closest(".feed");
  const bottom = area.scrollHeight - area.scrollTop - area.clientHeight < 60;
  const ol = el.querySelector("ol");
  const follow = ol.scrollHeight - ol.scrollTop - ol.clientHeight < 48;
  if (!from) ol.innerHTML = historyRows(job, list);
  else ol.insertAdjacentHTML("beforeend", rows.map(eventRow).join(""));
  if (follow) ol.scrollTop = ol.scrollHeight;
  if (bottom) area.scrollTop = area.scrollHeight;
}
document.addEventListener(
  "toggle",
  async ({ target: el }) => {
    const id = el.dataset.job;
    if (!id || !el.isConnected) return;
    expanded.set(id, el.open);
    el.closest("section")
      .querySelector(".history-toggle")
      .setAttribute("aria-expanded", el.open);
    const ol = el.querySelector("ol");
    if (!el.open) {
      ol.replaceChildren();
      return;
    }
    const list = timeline.get(id) || [];
    if (!ol.children.length) {
      ol.innerHTML = historyRows(id, list);
      ol.scrollTop = ol.scrollHeight;
    }
    const workspace = owner(id);
    const job = workspace?.jobs.find((j) => j.id === id);
    if (job && list.length < job.count) {
      try {
        const { tail } = await api("activity", {
          project: workspace.id,
          watch: id,
          from: list.length,
        });
        appendRows(tail);
      } catch (e) {
        warn(e);
      }
    }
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
    restart: "Работа продолжена после перезапуска",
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
      : n.type === "resume" || n.type === "restart"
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
  const previous = wait ? rows : rows.slice(0, -1);
  const current = wait
    ? `<div class="notice">${icon("clock")}<div class="facts"><b>${j.reviewing ? "Ожидаем рецензента" : j.blocked === "incompatible" ? "Нет подходящей модели" : j.blocked === "paused" ? "Нет активных исполнителей" : j.blocked === "quota" ? "Ожидаем доступную квоту" : "Ожидаем свободного агента"}</b>${j.waitUntil ? dateTime(j.waitUntil) : ""}</div></div>`
    : alertRow(rows.at(-1));
  return `<div class="notices" role="status">${previous.length ? `<details><summary>${current}<span class="events-total" title="Предыдущие события">${icon("chevron-right")}${counter(previous.length)}<span class="sr">Предыдущие события</span></span></summary>${previous.map(alertRow).join("")}</details>` : current}</div>`;
}
function taskFacts(j) {
  const a = agent(j.author || j.target);
  const model = j.usedModel || j.model;
  const effort =
    j.status === "running" ? j.usedEffort : (j.effort ?? j.usedEffort);
  const levels = a?.efforts?.[model || a.defaultModel] || a?.efforts?.["*"];
  if (!pending(j) || j.reviewing || !levels?.levels?.length)
    return modelFacts(model, effort);
  return (
    fact("cpu", "Модель", model) +
    button(
      "effort",
      "brain",
      effort || levels.default || "Авто",
      "Изменить уровень рассуждений",
      j.id,
    )
  );
}
function message(j) {
  const a = agent(j.reviewing ? j.reviewer : j.author || j.worker);
  const prompts = [
    `<div class="user">${esc(j.text)}${media(j.text)}<time class="right">${time(j.time)}</time></div>`,
    ...j.events
      .filter((x) => x.startsWith("Корректировка"))
      .map((x) => {
        const text = x.replace(/^Корректировка(?: · |: )/, "");
        return `<div class="user correction" role="group" aria-label="Корректировка">${icon("corner-up-left")}<div>${esc(text)}${media(text)}</div></div>`;
      }),
  ];
  const rows = timeline.get(j.id);
  return `<section id="j${j.id}">${prompts.slice(0, -1).join("")}
 <div class="job-top">${prompts.at(-1)}
 <header>${avatar(a || agent(j.target))}<b>${jobAgent(j)}</b><small class="${j.status}">${j.retryAt ? fact("timer-reset", "Повтор", eventTime.format(j.retryAt)) : icon(statusIcon[j.status]) + statuses[j.status]}</small> <div class="meta facts">${taskFacts(j)}${!j.reviewing && j.reviewer ? fact("scan-eye", "Рецензент", agent(j.reviewer)?.name) : ""}</div><div class="grow"></div>${j.count == null ? "" : `<button type="button" class="history-toggle" data-op="history" data-id="${j.id}" aria-expanded="${isOpen(j)}">${icon("chevron-right")}Ход работы${counter(Math.max(j.count, rows?.length || 0))}</button>`}${j.retryAt ? button("retry", "rotate-ccw", "", "Повторить сейчас", j.id) : ""}${queueActions(j)}${pending(j) ? button("cancel", "square", "", "Остановить", j.id) : j.status !== "done" ? button("retry", "rotate-ccw", "Продолжить", "Продолжить задачу", j.id) : ""}</header>
 ${j.status === "running" ? `<div class="latest">${esc(latestMessage(rows))}</div>` : ""}
 </div>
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
      (!project || root(x).id === project) &&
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
      "jump",
      "focus",
      "split",
      "overview",
      "closePane",
      "maximize",
    ].includes(op)
  )
    throw Error("Сначала завершите запись");
  const projectById = state.projects.find((x) => x.id === id);
  switch (op) {
    case "manage":
      return manage(projectById);
    case "deleteProject":
      return popup(
        projectById.parent ? "Удалить копию?" : "Удалить проект?",
        projectId(projectById) +
          `<p>Будут удалены контейнер, файлы и чат. Введите название для подтверждения.</p><b>${esc(projectById.name)}</b>` +
          field("confirm", "Название"),
        "deleteProject",
        "Удалить навсегда",
      );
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
      const source = projectById;
      return popup(
        "Параллельная задача",
        projectId(projectById) +
          `<div class="agent-name">${fact("copy", "Копия файлов", source.name)}</div>` +
          `<label>Исполнитель<select name="agent"><option value="">Авто</option>${state.agents
            .filter((a) => eligible(projectById, a))
            .map((a) => `<option value="${a.id}">${esc(a.name)}</option>`)
            .join("")}</select></label>
        <label>Задача<textarea name="text" required rows="4" maxlength="16000">${esc(mode === "task" && draft && p === projectById ? draft.value : "")}</textarea></label>
        <label class="exact"><input type="checkbox" name="omitCaches" checked>Пропустить кэши с меткой CACHEDIR.TAG</label>
        <p class="hint">Чат откроется рядом. Копируются и скрытые файлы. GitHub общий для всех проектов. Слияние вручную.</p>`,
        "parallel",
        "Скопировать и запустить",
      );
    }
    case "sound":
      if (localStorage.getItem("mute")) {
        localStorage.removeItem("mute");
        unlockSound();
        chime("done");
      } else localStorage.setItem("mute", "on");
      render();
      return;
    case "push":
      await togglePush();
      render();
      return;
    case "olderEvents": {
      const ol = $("#j" + id + " .activity ol");
      const height = ol.scrollHeight;
      historyStart.set(id, Math.max(0, historyStart.get(id) - 160));
      ol.innerHTML = historyRows(id, timeline.get(id));
      ol.scrollTop += ol.scrollHeight - height;
      return;
    }
    case "history": {
      const log = $("#j" + id + " .activity");
      log.open = !log.open;
      return;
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
      localStorage.removeItem("push");
      location.reload();
      return;
    case "open":
      selectChat([], "", projectById);
      side = "queue";
      view = "chat";
      break;
    case "agents":
      selectChat([], "");
      api("prepareLogin").catch(() => {});
      view = op;
      break;
    case "projects":
      selectChat([], "");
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
    case "overview":
      selectChat([], "");
      break;
    case "jump":
      selectChat(
        panes.includes(id)
          ? panes
          : panes.length === 2
            ? panes.map((x) => (x === selected ? id : x))
            : [id],
        id,
      );
      break;
    case "split":
      splitWith(id);
      break;
    case "focus":
      if (id === selected) return;
      selectChat(panes, id);
      break;
    case "maximize":
      selectChat([id], id);
      break;
    case "closePane": {
      const rest = panes.filter((x) => x !== id);
      selectChat(rest, rest[0] || "");
      break;
    }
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
      const chatId = selected || p.id;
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
            thread: selected || undefined,
          },
          true,
        );
        if (p?.id === project && $("#draft")?.value === text) {
          $("#draft").value = "";
          drafts.delete(chatId);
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
        if (data.quota)
          $("#quota").innerHTML = limits(updated, sliderValues(form));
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
    case "github":
      return githubDialog();
    case "githubWeb":
      return githubWeb();
    case "copyCode":
      await navigator.clipboard.writeText($("#device code").textContent);
      return;
    case "githubToken": {
      popup(
        "GitHub",
        `<div class="agent-name">${githubIdentity()}</div>` +
          `<p>${p?.legacyGithub ? "Старый токен мог сохраниться на диске контейнера. Отзовите его перед заменой. " : ""}Токен доступен агентам всех проектов и копий.</p>` +
          (state.githubEnvAvailable
            ? '<label>Источник<select name="source"><option value="env">GITHUB_TOKEN сервера</option><option value="manual">Ввести вручную</option></select></label>'
            : "") +
          field("key", "Токен GitHub", "", "password"),
        "github",
        state.githubLogin ? "Заменить" : "Подключить",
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
    case "effort":
    case "editTask":
    case "deleteTask": {
      const workspace = owner(id);
      const job = workspace?.jobs.find((x) => x.id === id);
      if (!job) throw Error("Задача больше не существует");
      const edit = op === "editTask";
      const fields =
        projectId(workspace) +
        `<input type="hidden" name="job" value="${job.id}">
        <input type="hidden" name="status" value="${job.status}">
        <input type="hidden" name="version" value="${job.version || 0}">`;
      if (op === "effort") {
        const a = agent(job.author || job.target);
        const model = job.usedModel || job.model;
        const info = a.efforts[model || a.defaultModel] || a.efforts["*"];
        const value =
          job.status === "running"
            ? job.usedEffort
            : (job.effort ?? job.usedEffort);
        return popup(
          "Уровень рассуждений",
          fields +
            `<label>${esc(model)}<select name="effort" required>${info.levels.map((x) => `<option ${x === value ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>${job.status === "running" ? '<p class="hint">Задача продолжится с сохранённым контекстом. Перезапуск контейнера прервёт команды и консоль.</p>' : ""}`,
          op,
          job.status === "running" ? "Применить и продолжить" : "Сохранить",
        );
      }
      return popup(
        edit ? "Изменить задачу" : "Удалить задачу?",
        fields +
          (edit
            ? `<textarea aria-label="Задача" name="text" required autofocus maxlength="16000" rows="8">${esc(job.text)}</textarea>`
            : `<div class="remove-preview">${esc(job.text)}</div><p class="hint">Файлы и другие сообщения останутся.</p>`),
        op,
        edit ? "Сохранить" : "Удалить",
      );
    }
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
  if (
    !b &&
    e.target.matches(".pane:not(.active) .feed, .pane:not(.active) article") &&
    !window.getSelection()?.toString()
  ) {
    click("focus", e.target.closest(".pane").dataset.chat).catch(warn);
    return;
  }
  if (b) {
    const pane = b.closest(".pane");
    if (
      pane &&
      pane.dataset.chat !== selected &&
      ["file", "retry", "cancel", "correct"].includes(b.dataset.op)
    ) {
      try {
        selectChat(panes, pane.dataset.chat);
        render(false);
      } catch (e) {
        warn(e);
        return;
      }
    }
    b.disabled = true;
    click(b.dataset.op, b.dataset.id)
      .catch(warn)
      .finally(() => (b.disabled = false));
  }
};
document.oninput = (e) => {
  if (e.target.matches("input[data-window]")) {
    const value = e.target.value + "%";
    e.target.closest(".slider").querySelector("output").value = value;
    e.target.setAttribute("aria-valuetext", value);
  }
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
    e.target.matches(".divider") &&
    [
      "ArrowRight",
      "ArrowLeft",
      "ArrowUp",
      "ArrowDown",
      "Home",
      "End",
      "Enter",
    ].includes(e.key)
  ) {
    e.preventDefault();
    resizeChats(
      { Home: 25, End: 75, Enter: 50 }[e.key] ??
        ratio + (/Right|Down/.test(e.key) ? 5 : -5),
    );
    return;
  }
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
    setTimeout(
      poll,
      view === "chat" && (current || panes.length === 2) ? 900 : 2300,
    );
  }
}
poll();
