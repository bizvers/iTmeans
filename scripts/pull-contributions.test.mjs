import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sortOut, writeFiles, contributorHash } from "./pull-contributions.mjs";

const doc = (n, over = {}) => ({ name: `docs/contributions/u1__1__${n}`, uid: "u1", wordId: `w-0000000${n}`, term: `Term${n}`, topic: "web-development/frontend",
  ai: "google-ai-studio/gemini-3.5-flash", entry: JSON.stringify({ term: `Term${n}`, level: "basic", extra: "dropped" }), ...over });

test("contributions: grouped by topic, writer label keeps only a hash, junk refused and deleted, caps kept", () => {
  const docs = [doc(1), doc(2, { ai: "openai/gpt" }), doc(3, { entry: "{bad" }), doc(4, { topic: "../x/y" }), doc(5, { uid: "u2" }), doc(6), doc(7)];
  const out = sortOut(docs, { counts: { date: "2026-12-10", total: 0, by: {} }, date: "2026-12-10", perUser: 2, total: 3 });
  const list = out.files["web-development__frontend__contrib.json"];
  assert.deepEqual(list.map((e) => e.term), ["Term1", "Term5", "Term6"]);
  assert.equal(list[0]._writer, `contrib-${contributorHash("u1")}/google-ai-studio/gemini-3.5-flash`);
  assert.ok(!JSON.stringify(list).includes("u1") && !("extra" in list[0]));
  assert.equal(out.refused.length, 3);
  assert.ok(!out.remove.includes(docs[6].name)); // over the total cap: stays in Firestore for the next day
  assert.equal(out.counts.total, 3);
  // a new day starts the counts again; the contributor's own cap
  const next = sortOut([doc(1), doc(6), doc(7)], { counts: out.counts, date: "2026-12-11", perUser: 2, total: 100 });
  assert.equal(next.files["web-development__frontend__contrib.json"].length, 2);
  assert.deepEqual(next.refused.map((r) => r.why), ["contributor's daily limit"]);
});

test("waiting file: one entry per word, failed ones dropped by the checker (keepFailed false)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "contrib-"));
  assert.equal(writeFiles({ "a__b__contrib.json": [{ id: "w-1", term: "X" }] }, dir), 1);
  assert.equal(writeFiles({ "a__b__contrib.json": [{ id: "w-1", term: "X" }, { id: "w-2", term: "Y" }] }, dir), 1);
  const f = JSON.parse(fs.readFileSync(path.join(dir, "a__b__contrib.json"), "utf8"));
  assert.equal(f.keepFailed, false);
  assert.deepEqual(f.entries.map((e) => e.id), ["w-1", "w-2"]);
});
