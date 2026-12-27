import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { storage } from "./storage.js";

test("legacy database migrates, conceals credentials and rejects a different key without overwriting", (t) => {
  const dir = mkdtempSync(tmpdir() + "/aw-storage-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = dir + "/state.db",
    key = "ab".repeat(32);
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE state(id INTEGER PRIMARY KEY,body TEXT)");
  const original = {
    projects: [{ name: "Тест" }],
    agents: [{ key: "synthetic-secret" }],
  };
  db.prepare("INSERT INTO state VALUES (1,?)").run(JSON.stringify(original));
  db.close();
  const first = storage(dir, key);
  assert.deepEqual(first.state, original);
  first.close();
  assert.ok(!readFileSync(file).includes("synthetic-secret"));
  assert.throws(() => storage(dir, "cd".repeat(32)));
  const next = storage(dir, key);
  assert.deepEqual(next.state, original);
  next.close();
});
