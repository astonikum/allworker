import { DatabaseSync } from "node:sqlite";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function getKey(id, supplied) {
  if (supplied !== undefined) {
    if (!/^[a-f0-9]{64}$/i.test(supplied))
      throw Error(
        "AW_MASTER_KEY должен содержать 64 шестнадцатеричных символа",
      );
    return { id: "env", key: Buffer.from(supplied, "hex") };
  }
  if (id === "env")
    throw Error("Для открытия базы нужен исходный AW_MASTER_KEY");
  const dir = join(homedir(), ".config", "allworker", "keys");
  const name = id ?? randomBytes(16).toString("hex");
  if (!/^[a-f0-9]{32}$/.test(name))
    throw Error("Недопустимый идентификатор ключа");
  const path = join(dir, name);
  if (!id) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(path, randomBytes(32), { flag: "wx", mode: 0o600 });
    console.log("Сохраните резервную копию ключа отдельно от базы", path);
  }
  if (statSync(path).mode & 0o077)
    throw Error("Требуются права 0600 для " + path);
  return { id: name, key: readFileSync(path) };
}

export function storage(dir, supplied = process.env.AW_MASTER_KEY) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, "state.db"));
  db.exec(
    "PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY, body TEXT)",
  );
  const value = JSON.parse(
    db.prepare("SELECT body FROM state WHERE id=1").get()?.body ?? "null",
  );
  const legacy = Array.isArray(value?.agents) && Array.isArray(value?.projects);
  if (value && !legacy && value.version !== 1)
    throw Error("Неизвестный формат базы");
  const { id, key } = getKey(value?.keyId, supplied);
  function open() {
    if (!value) return { agents: [], projects: [] };
    if (legacy) return value;
    const bytes = Buffer.from(value.data, "base64");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      bytes.subarray(0, 12),
    );
    decipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        decipher.update(bytes.subarray(28)),
        decipher.final(),
      ]).toString(),
    );
  }
  const state = open();
  const write = db.prepare("INSERT OR REPLACE INTO state VALUES(1,?)");
  function save() {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const body = cipher.update(JSON.stringify(state), "utf8");
    const tail = cipher.final();
    const data = Buffer.concat([iv, cipher.getAuthTag(), body, tail]).toString(
      "base64",
    );
    write.run(JSON.stringify({ version: 1, keyId: id, data }));
  }
  if (legacy) {
    save();
    db.exec("VACUUM");
  }
  return { state, save, close: () => db.close() };
}
