// Full stage: the stored source is reused, and an objected entry is revised once. Scratch copy only, fake models.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const real = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "itmeans-expand-"));
for (const d of ["content/taxonomy", "content/settings", "agent/prompts"]) fs.cpSync(path.join(real, d), path.join(tmp, d), { recursive: true });
fs.rmSync(path.join(tmp, "content/settings/expand-tries.json"), { force: true });
process.env.ITMEANS_ROOT = tmp;
const { expand } = await import("./expand.mjs");
const { saveWord, wordsInTopic } = await import("./lib.mjs");
const { mockModel, MOCK_ROWS } = await import("./mock.mjs");
const { readSource } = await import("./checks.mjs");

const short = (term, id) => ({ id, term, domain: "web-development", subtopic: "frontend", letter: term[0], slug: term.toLowerCase(), status: "published",
  pronunciation_hi: "नमूना", field_meaning: { hi: "जाँच के लिए नमूना।" }, kind: { en: "term", hi: "शब्द" }, source_url: `https://en.wikipedia.org/wiki/${term}`,
  written_by: "mock/writer-1", checked_by: ["mock/checker-1"], created_at: "2026-11-20" });

const entry = (term, literal) => ({ term, level: "basic", term_hi: null, literal_meaning: { hi: "नमूना अर्थ।", en: literal }, field_meaning_en: "This is a sample made for testing.",
  effect: { hi: "जाँच आसान होती है।", en: "Testing becomes easier." }, effect_flow: [{ hi: "एक", en: "One" }, { hi: "दो", en: "Two" }, { hi: "तीन", en: "Three" }],
  usage: { hi: "परीक्षण में।", en: "In testing." }, example: { hi: "नक़ली उदाहरण।", en: "A fake example." }, caution: { hi: "असली नहीं।", en: "Not real." }, related: ["Alpha thing", "Beta thing"] });

// the writer's first version is "wrong"; the revision (it sees the objection) is right. Checkers object to "wrong".
function fakePool(calls) {
  return { async ask(role, prompt, exclude = []) {
    calls.push({ role, prompt });
    const row = MOCK_ROWS.find((r) => r.role.includes(role) && !exclude.includes(r.company)) ?? MOCK_ROWS[0];
    if (prompt.includes("You write the FULL entries")) return { row, text: JSON.stringify({ entries: [entry("Gizmo", prompt.includes("A checker objected") ? "A right meaning." : "A wrong meaning.")] }) };
    if (prompt.includes("independent checker") && prompt.includes("A wrong meaning.")) return { row, text: JSON.stringify({ belongs_to_subtopic: true, literal_ok: false, field_ok: true, effect_usage_ok: true, hi_en_same: true, level_ok: true, score: 40, objections: ["literal meaning is wrong"] }) };
    return { row, text: mockModel(row, prompt) };
  } };
}

test("stored source is reused and an objected entry is revised once", async () => {
  saveWord(short("Gizmo", "w-aaaaaaaa"));
  const calls = [];
  let searched = 0;
  const out = await expand({ domainId: "web-development", subId: "frontend", pool: fakePool(calls),
    reread: async (url) => ({ ok: true, url, text: "Gizmo is named here." }), resolve: async () => { searched++; return { ok: false, reason: "no trusted source" }; } });
  assert.deepEqual(out.results, [{ term: "Gizmo", status: "expanded", revised: true }]);
  assert.equal(searched, 0);
  const w = wordsInTopic("web-development", "frontend").find((x) => x.w.slug === "gizmo").w;
  assert.equal(w.literal_meaning.en, "A right meaning.");
  assert.equal(w.source_url, "https://en.wikipedia.org/wiki/Gizmo");
  assert.equal(w.created_at, "2026-11-20");
  assert.equal(calls.filter((c) => c.prompt.includes("You write the FULL entries")).length, 2);
});

test("no source: the writer is not asked; a busy source site does not count as a try", async () => {
  saveWord(short("Doodad", "w-bbbbbbbb"));
  const calls = [];
  const out = await expand({ domainId: "web-development", subId: "frontend", pool: fakePool(calls),
    reread: async () => ({ ok: false }), resolve: async () => ({ ok: false, reason: "no trusted source: Wikipedia HTTP 429" }) });
  assert.equal(out.results[0].status, "failed");
  assert.equal(calls.length, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, "content/settings/expand-tries.json"), "utf8"))["w-bbbbbbbb"], undefined);
});

test("status: only a checked word with a sound source is ready", async () => {
  const { detailStatus } = await import("./detail-status.mjs");
  const w = short("Widget", "w-cccccccc");
  assert.equal(detailStatus(w).status, "ready");
  assert.deepEqual(detailStatus({ ...w, checked_by: [] }), { status: "short", why: "unreviewed" });
  assert.deepEqual(detailStatus(w, { doubtful: { [`${w.source_url} Widget`]: "list-page" } }), { status: "short", why: "list-page" });
  assert.deepEqual(detailStatus(w, { tries: { [w.id]: 1 }, why: { [w.id]: "back-translation mismatch (score 20)" } }), { status: "stuck", why: "meaning-mismatch" });
  assert.equal(detailStatus({ ...w, effect: {}, literal_meaning: {} }).status, "done");
});

test("readSource reads only the trusted sites", async () => {
  let asked = 0;
  const r = await readSource("https://example.com/wiki/Gizmo", "Gizmo", async () => { asked++; return { ok: true }; });
  assert.equal(r.ok, false);
  assert.equal(asked, 0);
});
