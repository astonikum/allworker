import { isolated } from "./worker.js";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { WebSocketServer } from "ws";

const bridge = readFileSync("terminal.py", "utf8");

function loginProcess() {
  return spawn("docker", [
    ...isolated,
    "timeout",
    "990",
    "sh",
    "-c",
    'IFS= read -r provider && exec timeout 900 python3 -c "$1" . "$provider"',
    "sh",
    bridge,
  ]);
}

let standby;
export function prepareLogin() {
  if (standby) return;
  const proc = (standby = loginProcess());
  const discard = () => {
    if (standby === proc) {
      standby = undefined;
      proc.stdin.end();
    }
  };
  proc.on("error", discard);
  proc.stdin.on("error", discard);
  proc.once("close", discard);
  setTimeout(discard, 90000).unref();
}

export function terminals(server, session, authorize, connected) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 262144 });
  server.on("upgrade", (req, socket, head) => {
    if (!req.url.startsWith("/terminal?")) return socket.destroy();
    const url = new URL(req.url, "http://localhost");
    const folder = url.searchParams.get("folder") ?? ".";
    const agentId = url.searchParams.get("agent");
    const id = session(req);
    const project =
      id && authorize(req, url.searchParams.get("project"), agentId);
    if (
      !project ||
      url.pathname !== "/terminal" ||
      folder.startsWith("/") ||
      folder.includes("\0") ||
      folder.split("/").includes("..") ||
      folder.length > 4096
    ) {
      socket.on("error", () => socket.destroy());
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.session = id;
      const proc = agentId
        ? standby || loginProcess()
        : spawn("docker", [
            "exec",
            "-i",
            ...(project.githubKey || project.githubEnv
              ? ["-e", "GH_CONFIG_DIR=/dev/shm/aw-gh"]
              : []),
            project.box,
            "python3",
            "-c",
            bridge,
            folder,
          ]);
      const send = (data) => {
        if (ws.readyState !== ws.OPEN) return;
        if (ws.bufferedAmount > 4194304) return ws.terminate();
        ws.send(data);
      };
      proc.stdout.on("data", send);
      let credential = "";
      if (agentId) {
        // terminal.py emits the credential only after a successful login. Docker cleanup can lag.
        proc.stderr.setEncoding("utf8");
        proc.stderr.on("data", (chunk) => {
          credential = (credential + chunk).slice(-65536);
          if (!credential.endsWith("\n") || ws.readyState !== ws.OPEN) return;
          const frame = credential.trimEnd().split("\n").at(-1);
          if (!frame.startsWith("AW_AUTH:")) return;
          try {
            const auth = JSON.parse(frame.slice(8));
            credential = "";
            if (
              !auth?.tokens?.access_token &&
              !auth?.claudeAiOauth?.accessToken
            )
              throw Error();
            connected(project, auth);
            ws.close(1000, "Подключено");
          } catch {
            ws.close(1011, "Не удалось сохранить вход");
          }
        });
      } else proc.stderr.on("data", send);
      proc.on("error", () => ws.close(1011, "Docker недоступен"));
      proc.on("close", (code) => {
        if (ws.readyState === ws.OPEN)
          ws.close(!agentId && code === 0 ? 1000 : 1011);
      });
      proc.stdin.on("error", () => ws.close(1011));
      if (agentId) {
        standby = undefined;
        proc.stdin.write(project.type + "\n");
      }
      ws.on("message", (raw) => {
        let event;
        try {
          event = JSON.parse(raw);
        } catch {
          return ws.close(1007);
        }
        if (
          typeof event !== "string" &&
          !(
            Array.isArray(event) &&
            event.length === 2 &&
            event.every((n) => Number.isInteger(n) && n >= 1 && n <= 2000)
          )
        )
          return ws.close(1008);
        if (!proc.stdin.write(JSON.stringify(event) + "\n")) ws.pause();
      });
      proc.stdin.on("drain", () => ws.resume());
      ws.on("error", () => ws.terminate());
      ws.on("close", () => {
        proc.stdin.end();
        const timer = setTimeout(() => proc.kill(), 2000);
        timer.unref();
      });
    });
  });
  return (id) => {
    for (const socket of sockets.clients)
      if (socket.session === id) socket.terminate();
  };
}
