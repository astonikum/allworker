import { isolated } from "./worker.js";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { WebSocketServer } from "ws";

const bridge = readFileSync("terminal.py", "utf8");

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
      const proc = spawn(
        "docker",
        agentId
          ? [
              ...isolated,
              "timeout",
              "900",
              "python3",
              "-c",
              bridge,
              ".",
              project.type,
            ]
          : [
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
            ],
      );
      const send = (data) => {
        if (ws.readyState !== ws.OPEN) return;
        if (ws.bufferedAmount > 4194304) return ws.terminate();
        ws.send(data);
      };
      proc.stdout.on("data", send);
      let credential = "";
      if (agentId)
        proc.stderr.on(
          "data",
          (chunk) => (credential = (credential + chunk).slice(-65536)),
        );
      else proc.stderr.on("data", send);
      proc.on("error", () => ws.close(1011, "Docker недоступен"));
      proc.on("close", (code) => {
        if (agentId && code === 0 && ws.readyState === ws.OPEN) {
          try {
            const auth = JSON.parse(credential.trim().split("\n").at(-1));
            if (
              !auth?.tokens?.access_token &&
              !auth?.claudeAiOauth?.accessToken
            )
              throw Error();
            connected(project, auth);
            return ws.close(1000, "Подключено");
          } catch {
            return ws.close(1011, "Не удалось сохранить вход");
          }
        }
        ws.close(code === 0 ? 1000 : 1011);
      });
      proc.stdin.on("error", () => ws.close(1011));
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
