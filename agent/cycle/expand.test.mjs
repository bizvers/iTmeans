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
const { saveWord, deleteWord, wordsInTopic } = await import("./lib.mjs");
const { mockModel, MOCK_ROWS } = await import("./mock.mjs");
const { readSource } = await import("./checks.mjs");

const short = (term, id) => ({ id, term, domain: "web-development", subtopic: "frontend", letter: term[0], slug: term.toLowerCase(), status: "published",
  pronunciation_hi: "नमूना", field_meaning: { hi: "जाँच के लिए नमूना।" }, kind: { en: "term", hi: "शब्द" }, source_url: `https://en.wikipedia.org/wiki/${term}`,
  written_by: "mock/writer-1", checked_by: ["mock/checker-1"], created_at: "2026-11-20" });

const entry = (term, literal) => ({ term, level: "basic", term_hi: null, literal_meaning: { hi: "नमूना अर्थ।", en: literal }, field_meaning_en: "This is a sample made for testing.",
  effect: { hi: "जाँच आसान होती है।", en: "Testing becomes easier." }, effect_flow: [{ hi: "एक", en: "One" }, { hi: "दो", en: "Two" }, { hi: "तीन", en: "Three" }],
  usage: { hi: "परीक्षण में।", en: "In testing." }, example: { hi: "यह एक नक़ली उदाहरण है।", en: "This is a fake example." }, caution: { hi: "असली नहीं।", en: "Not real." }, related: ["Alpha thing", "Beta thing"] });

// the writer's first version is "wrong"; the revision (it sees the objection) is right. Checkers object to "wrong".
function fakePool(calls) {
  return { async ask(role, prompt, exclude = []) {
    calls.push({ role, prompt });
    const row = MOCK_ROWS.find((r) => r.role.includes(role) && !exclude.includes(r.company)) ?? MOCK_ROWS[0];
    if (prompt.includes("You write the FULL entries")) {
      const terms = [...prompt.split("Terms:")[1].matchAll(/^- "([^"]+)"/gm)].map((m) => m[1]);
      return { row, text: JSON.stringify({ entries: terms.map((t) => entry(t, t === "Gizmo" && !prompt.includes("A checker objected") ? "A wrong meaning." : "A right meaning.")) }) };
    }
    return { row, text: mockModel(row, prompt) }; // grouped check: mock objects to "A wrong meaning." and to terms with "Bad"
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

test("a group of 5: writing in twos, one check request per checker, the doubtful one revised and still refused", async () => {
  deleteWord("web-development", "frontend", "doodad"); // left over from the test above
  const terms = ["Knob", "Lever", "Pulley", "Ratchet", "Bad widget"];
  terms.forEach((t, i) => saveWord(short(t, `w-dddddd${"abcde"[i]}${"abcde"[i]}`)));
  const calls = [];
  const out = await expand({ domainId: "web-development", subId: "frontend", pool: fakePool(calls), reread: async (url, term) => ({ ok: true, url, text: `${term} page` }) });
  const by = (s) => out.results.filter((r) => r.status === s).map((r) => r.term).sort();
  assert.deepEqual(by("expanded"), ["Knob", "Lever", "Pulley", "Ratchet"]);
  assert.deepEqual(by("failed"), ["Bad widget"]);
  const n = (re) => calls.filter((c) => re.test(c.prompt)).length;
  assert.equal(n(/You write the FULL entries/), 4);  // 3 requests of up to 2 words, then 1 revision
  assert.equal(n(/ENTRIES: /), 4);                   // 2 checkers for the group, 2 for the revised word
  assert.equal(n(/HINDI TEXTS: /), 1);               // back-translation only for the 4 that passed the first check
  for (const c of calls.filter((c) => /ENTRIES: /.test(c.prompt))) assert.ok(!/Lorem/.test(c.prompt));
});

test("no checker left: the group waits, nothing is counted against its words, the run goes on", async () => {
  saveWord(short("Sprocket", "w-eeeeeeee"));
  const calls = [], base = fakePool(calls);
  const pool = { rows: MOCK_ROWS, async ask(role, prompt, exclude = []) {
    if (role === "checker") { calls.push({ role, prompt }); throw new Error(`no model available for checker (excluded: ${exclude.join(",")})`); }
    return base.ask(role, prompt, exclude);
  } };
  const out = await expand({ domainId: "web-development", subId: "frontend", pool, reread: async (url, term) => ({ ok: true, url, text: `${term} page` }) });
  const words = out.results.filter((r) => r.term !== "(rest)");
  assert.ok(words.length && words.every((r) => r.status === "waiting")); // also "Bad widget", left from the test above
  assert.ok(out.results.some((r) => r.status === "stopped")); // no checker at all: no more groups are written this run
  assert.ok(out.results.some((r) => r.term === "Sprocket"));
  const tries = JSON.parse(fs.readFileSync(path.join(tmp, "content/settings/expand-tries.json"), "utf8"));
  assert.equal(tries["w-eeeeeeee"], undefined);
});

test("a word that waited for a checker is not written again: its kept entry is checked in the next run", async () => {
  const calls = [];
  const out = await expand({ domainId: "web-development", subId: "frontend", pool: fakePool(calls), reread: async (url, term) => ({ ok: true, url, text: `${term} page` }) });
  assert.equal(out.results.find((r) => r.term === "Sprocket")?.status, "expanded");
  const firstWrite = calls.filter((c) => c.prompt.includes("You write the FULL entries") && !c.prompt.includes("A checker objected"));
  assert.ok(firstWrite.every((c) => !c.prompt.includes('"Sprocket"'))); // kept from the run above
  const pending = JSON.parse(fs.readFileSync(path.join(tmp, "content/settings/expand-pending.json"), "utf8"));
  assert.equal(pending["w-eeeeeeee"], undefined); // checked now: no longer kept
});

test("back-translation mismatch: the revision is told what the Hindi says in English", async () => {
  saveWord(short("Grommet", "w-gggggggg"));
  const calls = [];
  const base = fakePool(calls);
  const pool = { async ask(role, prompt, exclude = []) {
    if (/PAIRS: /.test(prompt) && !calls.some((c) => c.prompt.includes("A checker objected"))) { calls.push({ role, prompt }); return { row: MOCK_ROWS[1], text: JSON.stringify({ results: JSON.parse(prompt.split("PAIRS: ")[1].split("\n")[0]).map(() => ({ same: false, score: 40 })) }) }; }
    return base.ask(role, prompt, exclude);
  } };
  await expand({ domainId: "web-development", subId: "frontend", pool, reread: async (url, term) => ({ ok: true, url, text: `${term} page` }) });
  const revision = calls.find((c) => c.prompt.includes("A checker objected") && c.prompt.includes('"Grommet"'));
  assert.ok(revision, "Grommet was revised");
  assert.match(revision.prompt, /put back into English, reads: "/);
});

test("a checker that rewrites the term is matched by position", async () => {
  saveWord(short("Flange", "w-ffffffff"));
  const base = fakePool([]);
  const pool = { async ask(role, prompt, exclude = []) {
    const r = await base.ask(role, prompt, exclude);
    if (!/ENTRIES: /.test(prompt)) return r;
    const j = JSON.parse(r.text);
    j.results.forEach((v) => { v.term = `the ${v.term} thing`; });
    return { ...r, text: JSON.stringify(j) };
  } };
  const out = await expand({ domainId: "web-development", subId: "frontend", pool, reread: async (url, term) => ({ ok: true, url, text: `${term} page` }) });
  assert.deepEqual(out.results.filter((r) => r.term === "Flange").map((r) => r.status), ["expanded"]);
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

test("a checker that gives no verdict is replaced by a checker of another company", async () => {
  saveWord(short("Grommet", "w-iiiiiiii"));
  const base = fakePool([]);
  let silent = 0;
  const companies = [];
  const pool = { async ask(role, prompt, exclude = []) {
    const r = await base.ask(role, prompt, exclude);
    if (!/ENTRIES: /.test(prompt)) return r;
    companies.push(r.row.company);
    if (silent++ === 0) return { ...r, text: '{"results":[]}' }; // the first checker says nothing
    return r;
  } };
  const out = await expand({ domainId: "web-development", subId: "frontend", pool, reread: async (url, term) => ({ ok: true, url, text: `${term} page` }) });
  const g = out.results.find((r) => r.term === "Grommet");
  assert.ok(["expanded", "waiting"].includes(g.status), g.status); // never "failed" for silence
  assert.equal(new Set(companies).size, companies.length);           // every checker from a different company
});

test("auto: topic after topic in the site's order; nothing started after the time is up", async () => {
  const { expandAuto } = await import("./expand.mjs");
  const timeUp = await expandAuto({ pool: fakePool([]), minutes: -1, reread: async (url, term) => ({ ok: true, url, text: `${term} page` }) });
  assert.equal(timeUp.results.filter((r) => r.status === "expanded").length, 0);
  saveWord(short("Hinge", "w-jjjjjjjj"));
  const out = await expandAuto({ pool: fakePool([]), minutes: 5, reread: async (url, term) => ({ ok: true, url, text: `${term} page` }) });
  assert.ok(out.topics.includes("web-development/frontend"));
  assert.ok(out.results.some((r) => r.term === "Hinge" && r.status === "expanded"));
});

test("new detail: literal meaning, effect and example must not be empty repeats", async () => {
  const { detailQualityCheck } = await import("./checks.mjs");
  const w = { ...short("Call stack", "w-gggggggg"), pronunciation_hi: "कॉल स्टैक", ...entry("Call stack", "A pile of calls."), field_meaning: { hi: "फ़ंक्शन कॉल का ढेर।", en: "A pile of function calls." } };
  assert.deepEqual(detailQualityCheck(w), []);
  assert.match(detailQualityCheck({ ...w, literal_meaning: { hi: "कॉल स्टैक", en: "Call stack" } }).join("|"), /literal meaning/);
  assert.match(detailQualityCheck({ ...w, effect: { hi: "यह फ़ंक्शन कॉल का ढेर।", en: "It is a pile." } }).join("|"), /effect only repeats/);
  assert.match(detailQualityCheck({ ...w, example: { hi: "कोड", en: "f();" } }).join("|"), /sentence, not code/);
  assert.deepEqual(detailQualityCheck(short("Gizmo", "w-hhhhhhhh")), []); // a short word has no detail to check
});

test("readSource reads only the trusted sites", async () => {
  let asked = 0;
  const r = await readSource("https://example.com/wiki/Gizmo", "Gizmo", async () => { asked++; return { ok: true }; });
  assert.equal(r.ok, false);
  assert.equal(asked, 0);
});
