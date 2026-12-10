// Detail written outside the free models: only checked here. Scratch copy only, fake models.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const real = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "itmeans-prewritten-"));
for (const d of ["content/taxonomy", "content/settings", "agent/prompts", "config"]) fs.cpSync(path.join(real, d), path.join(tmp, d), { recursive: true });
process.env.ITMEANS_ROOT = tmp;
const { checkFile } = await import("./prewritten.mjs");
const { saveWord, wordsInTopic } = await import("./lib.mjs");
const { mockModel, MOCK_ROWS } = await import("./mock.mjs");

const short = (term, id) => ({ id, term, domain: "web-development", subtopic: "frontend", letter: term[0], slug: term.toLowerCase().replace(/\s+/g, "-"), status: "published",
  pronunciation_hi: "नमूना", field_meaning: { hi: "जाँच के लिए नमूना।" }, kind: { en: "term", hi: "शब्द" }, source_url: `https://en.wikipedia.org/wiki/${term}`,
  written_by: "mock/writer-1", checked_by: ["mock/checker-1"], created_at: "2026-11-20" });
const entry = (id, term, literal) => ({ id, term, level: "basic", term_hi: null, literal_meaning: { hi: "नमूना अर्थ।", en: literal }, field_meaning_en: "This is a sample made for testing.",
  effect: { hi: "जाँच आसान होती है।", en: "Testing becomes easier." }, effect_flow: [{ hi: "एक", en: "One" }, { hi: "दो", en: "Two" }, { hi: "तीन", en: "Three" }],
  usage: { hi: "परीक्षण में।", en: "In testing." }, example: { hi: "यह एक नक़ली उदाहरण है।", en: "This is a fake example." }, caution: { hi: "असली नहीं।", en: "Not real." }, related: ["Alpha thing", "Beta thing"] });

test("Claude-written detail: checked by two other companies, passing words saved, failing ones kept with objections", async () => {
  saveWord(short("Knob", "w-pppppppa"));
  saveWord(short("Lever", "w-pppppppb"));
  const dir = path.join(tmp, "content/prewritten");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "web-development__frontend.json");
  fs.writeFileSync(file, JSON.stringify({ writer: "anthropic/claude-test", entries: [
    entry("w-pppppppa", "Knob", "A right meaning."), entry("w-pppppppb", "Lever", "A wrong meaning."), entry("w-zzzzzzzz", "Ghost", "A right meaning.")] }));
  const calls = [];
  const pool = { async ask(role, prompt, exclude = []) {
    calls.push({ role, prompt, exclude });
    assert.notEqual(role, "writer"); // nothing is written here
    const row = MOCK_ROWS.find((r) => r.role.includes(role) && !exclude.includes(r.company));
    return { row, text: mockModel(row, prompt) };
  } };
  const out = await checkFile(file, { pool, reread: async (url, term) => ({ ok: true, url, text: `${term} page` }) });
  const st = Object.fromEntries(out.map((r) => [r.term, r.status]));
  assert.deepEqual(st, { Knob: "expanded", Lever: "failed", Ghost: "failed" });
  const knob = wordsInTopic("web-development", "frontend").find((x) => x.w.id === "w-pppppppa").w;
  assert.equal(knob.written_by, "anthropic/claude-test");
  assert.equal(knob.checked_by.length, 2);
  assert.equal(knob.created_at, "2026-11-20");
  for (const c of calls.filter((c) => /ENTRIES: /.test(c.prompt))) assert.ok(c.exclude.includes("Anthropic")); // the writer's company never checks
  const left = JSON.parse(fs.readFileSync(file, "utf8")).entries;
  assert.deepEqual(left.map((e) => e.term), ["Lever"]); // the unknown id is reported, not kept
  assert.ok(left[0]._objections.length);
});

test("a contribution written with Gemini: Google never checks it, a failed one is dropped, the label is kept as written_by", async () => {
  saveWord(short("Pulley", "w-pppppppc"));
  saveWord(short("Ratchet", "w-pppppppd"));
  const { writerRow } = await import("./prewritten.mjs");
  const label = "contrib-abc123/google-ai-studio/gemini-3.5-flash";
  assert.equal(writerRow(label).company, "Google");
  assert.equal(writerRow("anthropic/claude-x").company, "Anthropic");
  const file = path.join(tmp, "content/prewritten/web-development__frontend__contrib.json");
  fs.writeFileSync(file, JSON.stringify({ keepFailed: false, entries: [
    { ...entry("w-pppppppc", "Pulley", "A right meaning."), _writer: label }, { ...entry("w-pppppppd", "Ratchet", "A wrong meaning."), _writer: label }] }));
  const calls = [];
  const pool = { async ask(role, prompt, exclude = []) {
    calls.push({ prompt, exclude });
    const row = MOCK_ROWS.find((r) => r.role.includes(role) && !exclude.includes(r.company));
    return { row, text: mockModel(row, prompt) };
  } };
  const out = await checkFile(file, { pool, reread: async (url, term) => ({ ok: true, url, text: `${term} page` }) });
  assert.deepEqual(Object.fromEntries(out.map((r) => [r.term, r.status])), { Pulley: "expanded", Ratchet: "failed" });
  for (const c of calls.filter((c) => /ENTRIES: /.test(c.prompt))) assert.ok(c.exclude.includes("Google"));
  assert.equal(wordsInTopic("web-development", "frontend").find((x) => x.w.id === "w-pppppppc").w.written_by, label);
  assert.equal(fs.existsSync(file), false); // nothing left: the failed one is dropped
});
