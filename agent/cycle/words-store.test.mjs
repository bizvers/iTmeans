import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { allWords, wordsIn, putWord, removeWord, hasSlug, countIn, packAll, readPack, letterOf } from "./words-store.mjs";

const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), "itm-words-"));
const word = (term, extra = {}) => ({ id: `w-${term.toLowerCase().replace(/[^a-z]/g, "").padEnd(8, "x").slice(0, 8)}`, term, domain: "web-development", subtopic: "frontend", letter: letterOf(term), slug: term.toLowerCase().replace(/[^a-z0-9]+/g, "-"), status: "published", ...extra });
const loose = (root, w) => { const d = path.join(root, w.domain, w.subtopic); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, `${w.slug}.json`), JSON.stringify(w, null, 2) + "\n"); };

test("putWord writes one sorted line per word into <LETTER>.jsonl and replaces by id", () => {
  const root = mk();
  putWord(root, word("Grid")); putWord(root, word("Flexbox")); putWord(root, word("Float"));
  const f = path.join(root, "web-development/frontend");
  assert.deepEqual(fs.readdirSync(f).sort(), ["F.jsonl", "G.jsonl"]);
  assert.deepEqual(readPack(path.join(f, "F.jsonl")).map((w) => w.slug), ["flexbox", "float"]);
  putWord(root, { ...word("Float"), level: "basic" });
  assert.equal(readPack(path.join(f, "F.jsonl")).length, 2);
  assert.equal(readPack(path.join(f, "F.jsonl")).find((w) => w.slug === "float").level, "basic");
  assert.equal(fs.readFileSync(path.join(f, "F.jsonl"), "utf8").split("\n").length, 3, "2 lines + trailing newline");
});

test("reads packs and loose files together; counts and hasSlug see both", () => {
  const root = mk();
  putWord(root, word("Grid")); loose(root, word("Anchor"));
  assert.equal(allWords(root).length, 2);
  assert.equal(countIn(root, "web-development", "frontend"), 2);
  assert.ok(hasSlug(root, "web-development", "frontend", "anchor") && hasSlug(root, "web-development", "frontend", "grid"));
  assert.ok(!hasSlug(root, "web-development", "frontend", "nope"));
  assert.deepEqual(wordsIn(root, "web-development", "frontend").map((x) => x.packed).sort(), [false, true]);
});

test("putWord removes the loose file of the same slug; removeWord removes from pack or loose", () => {
  const root = mk();
  loose(root, word("Anchor"));
  putWord(root, { ...word("Anchor"), level: "basic" });
  assert.ok(!fs.existsSync(path.join(root, "web-development/frontend/anchor.json")));
  assert.equal(allWords(root).length, 1);
  assert.ok(removeWord(root, "web-development", "frontend", "anchor"));
  assert.equal(allWords(root).length, 0);
  assert.ok(!fs.existsSync(path.join(root, "web-development/frontend/A.jsonl")), "an empty pack file is deleted");
  assert.ok(!removeWord(root, "web-development", "frontend", "anchor"));
});

test("packAll: every word is the same after packing; loose files go; running again does nothing", () => {
  const root = mk();
  const ws = ["Anchor", "Angular", "Grid", "Flexbox"].map((t) => word(t, { field_meaning: { hi: "अर्थ" }, kind: { en: "term", hi: "शब्द" } }));
  ws.forEach((w) => loose(root, w));
  const before = JSON.stringify(allWords(root).map((x) => x.w).sort((a, b) => a.id.localeCompare(b.id)));
  const dry = packAll(root, { dry: true });
  assert.equal(dry.packs, 3); assert.equal(allWords(root).filter((x) => !x.packed).length, 4, "dry run writes nothing");
  const r = packAll(root);
  assert.deepEqual(r.bad, []); assert.equal(r.loose, 0);
  assert.equal(allWords(root).filter((x) => !x.packed).length, 0);
  assert.equal(JSON.stringify(allWords(root).map((x) => x.w).sort((a, b) => a.id.localeCompare(b.id))), before);
  assert.equal(packAll(root).words, 0);
});

test("packAll refuses (and deletes nothing) when a loose file does not match its name or folder", () => {
  const root = mk();
  const w = word("Grid"); loose(root, w);
  fs.renameSync(path.join(root, "web-development/frontend/grid.json"), path.join(root, "web-development/frontend/other.json"));
  const r = packAll(root);
  assert.equal(r.bad.length, 1);
  assert.ok(fs.existsSync(path.join(root, "web-development/frontend/other.json")));
});
