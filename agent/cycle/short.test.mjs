import { readFileSync } from "node:fs";
// Run: node --test agent/cycle   (scratch copy of the repo; fake models)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const real = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "itmeans-short-"));
for (const d of ["content/taxonomy", "content/settings", "agent/prompts"]) fs.cpSync(path.join(real, d), path.join(tmp, d), { recursive: true });
// the copy starts from nothing done: the real progress / suggestions (finished topics, a running review) are not the test's
for (const f of ["progress.json", "suggestions.json"]) fs.rmSync(path.join(tmp, "content/settings", f), { force: true });
process.env.ITMEANS_ROOT = tmp;
const { runCycle } = await import("./cycle.mjs");
const { codeCheck, hasDetail } = await import("./checks.mjs");
const { rulesFor, currentTopic, topicFinished, topicCounts } = await import("./topic.mjs");
const { P, readJson, writeJson, ID_RE, loadWords, loadProgress } = await import("./lib.mjs");

const tax = () => readJson(P.taxonomy);
const base = readJson(P.settings);
// the tests below were written for the A-Z ("letters") way; since 6 Dec 2026 a topic without a rule takes 100 popular words
const set = (extra = {}) => writeJson(P.settings, { ...base, current_topic: "", domain_rules: {}, topic_rules: {}, stop_all: false, entry_stage: "short", no_daily_cap: false, daily_caps: base.daily_caps.map((c) => ({ ...c, cap: 500 })), ...extra,
  topic_defaults: { ...(base.topic_defaults ?? {}), mode: "letters", ...(extra.topic_defaults ?? {}) } });
writeJson(P.pause, { paused: false, reason: "", at: "" });
set();

test("rules: a topic without a rule takes 100 popular words (6 Dec 2026)", () => {
  assert.deepEqual(rulesFor({}, "a", "b"), { min: 5, max: 20, mode: "popular", target: 100 });
  assert.deepEqual(rulesFor({ topic_rules: { "a/b": { mode: "letters" } } }, "a", "b"), { min: 5, max: 20, mode: "letters", target: 520 });
});

test("rules: A-Z defaults 5..20, topic target 520; admin overrides per topic", () => {
  assert.deepEqual(rulesFor({ topic_defaults: { mode: "letters" } }, "a", "b"), { min: 5, max: 20, mode: "letters", target: 520 });
  const s = { topic_defaults: { mode: "letters", min: 3, max: 10 }, topic_rules: { "a/b": { mode: "popular" }, "a/c": { max: 8, min: 2 } } };
  assert.equal(rulesFor(s, "x", "y").target, 260);
  assert.equal(rulesFor(s, "a", "b").target, 100);
  assert.deepEqual([rulesFor(s, "a", "c").min, rulesFor(s, "a", "c").max], [2, 8]);
});

test("rules: a subject rule (domain_rules) covers every topic of that subject; a topic rule still wins", () => {
  const s = { domain_rules: { law: { mode: "popular", target: 100 } }, topic_rules: { "law/bns": { target: 300 }, "law/rti": { mode: "letters" } } };
  assert.deepEqual([rulesFor(s, "law", "ni-act").mode, rulesFor(s, "law", "ni-act").target], ["popular", 100]);
  assert.deepEqual([rulesFor(s, "law", "bns").mode, rulesFor(s, "law", "bns").target], ["popular", 300]);
  assert.equal(rulesFor(s, "law", "rti").mode, "letters");
  assert.equal(rulesFor(s, "ai", "x").mode, "popular"); // no rule: the default
});

test("Law focus: style 'hard' asks for terms of art; a finished chosen topic moves to the next topic of the SAME subject", async () => {
  const { currentTopic } = await import("./topic.mjs");
  const { styleLine } = await import("./short.mjs");
  const s = { domain_rules: { law: { mode: "popular", target: 100, style: "hard" } } };
  assert.equal(rulesFor(s, "law", "rti").style, "hard");
  assert.match(styleLine(rulesFor(s, "law", "rti")), /TECHNICAL/);
  assert.equal(styleLine(rulesFor(s, "ai", "x")), "");
  assert.match(styleLine(rulesFor(s, "law", "rti")), /NO section/);
  const { SECTION } = await import("./checks.mjs");
  assert.ok(SECTION.test("Section 152") && SECTION.test("Section 304B of the Indian Penal Code") && !SECTION.test("Dowry death"));
  const t = { domains: [
    { id: "web", active: true, order: 1, subtopics: [{ id: "a" }] },
    { id: "law", active: true, order: 5, subtopics: [{ id: "bns" }, { id: "rti" }] },
  ] };
  assert.equal(currentTopic(t, { current_topic: "law/bns" }, { done_topics: ["law/bns"] }).s.id, "rti");
  assert.equal(currentTopic(t, { current_topic: "law/bns" }, { done_topics: ["law/bns", "law/rti"] }).d.id, "web");
});

test("a short word is a full record with empty detail fields; a half-filled detail is rejected", () => {
  const t = tax();
  const w = { id: "w-aaaaaaaa", term: "Flexbox", letter: "F", slug: "flexbox", pronunciation_hi: "फ़्लेक्सबॉक्स", field_meaning: { hi: "लेआउट का तरीक़ा।" }, kind: { en: "term", hi: "शब्द" }, status: "published" };
  assert.deepEqual(codeCheck(w, { domain: "web-development", subtopic: "frontend", taxonomy: t }), []);
  assert.equal(hasDetail(w), false);
  assert.ok(codeCheck({ ...w, level: "basic" }, { domain: "web-development", subtopic: "frontend", taxonomy: t }).some((m) => /all-or-none/.test(m)));
  assert.ok(codeCheck({ ...w, kind: { en: "term" } }, { domain: "web-development", subtopic: "frontend", taxonomy: t }).length > 0);
});

test("one topic at a time, A..Z in turn, no forced words for X/Y/Z, topic done -> 5 suggestions and the next topic", async () => {
  let runs = 0;
  while (!loadProgress().done_topics.length && runs++ < 40) await runCycle({ mock: true, maxPerRun: 26 });
  const p = loadProgress();
  assert.deepEqual(p.done_topics, ["web-development/frontend"]);
  const words = loadWords().filter((x) => x.sub === "frontend");
  assert.equal(words.length, 23 * 7); // A..W have 7 fake words each; X, Y, Z have none and nothing was forced
  assert.ok(words.every((x) => ID_RE.test(x.w.id) && !hasDetail(x.w) && x.w.kind.en && x.w.checked_by.length === 0));
  assert.equal(loadWords().filter((x) => x.sub !== "frontend").length, 0, "only one topic was worked on");
  assert.ok(["X", "Y", "Z"].every((l) => p.exhausted["web-development/frontend"].includes(l)));
  const sug = readJson(P.suggestions);
  assert.equal(sug.length, 5);
  assert.equal(currentTopic(tax(), readJson(P.settings), p).s.id, "backend");
});

test("a word that came before never comes again (per subject)", async () => {
  const seen = loadWords().map((x) => x.w.slug);
  assert.equal(new Set(seen).size, seen.length);
});

test("every review_every words: three AIs check together; a doubtful word goes to held; writing waits", async () => {
  set({ topic_defaults: { review_every: 10 } });
  const f = path.join(P.words, "web-development/frontend/badword.json");
  writeJson(f, { id: "w-bbbbbbbb", term: "BadWord", domain: "web-development", subtopic: "frontend", letter: "B", slug: "badword", pronunciation_hi: "बैड", field_meaning: { hi: "नमूना।" }, kind: { en: "term", hi: "शब्द" }, status: "published", written_by: "x", checked_by: [], created_at: "2000-01-01", checked_at: null });
  const before = loadWords().length;
  await runCycle({ mock: true, maxPerRun: 0 }); // 0 new words: look at the review alone
  assert.equal(loadProgress().review_job, null, "the whole review finished in this run");
  assert.ok(fs.existsSync(path.join(P.held, "web-development__badword.json")));
  assert.ok(!fs.existsSync(f));
  assert.equal(loadWords().length, before - 1);
  const checked = loadWords().filter((x) => x.w.checked_by.length === 3);
  assert.equal(checked.length, 9);
  assert.ok(new Set(checked[0].w.checked_by.map((n) => n.split("/")[1])).size === 3);
});

test("no_daily_cap: the per-subject daily cap is ignored (model free limits still apply in Pool)", async () => {
  const zero = base.daily_caps.map((c) => ({ ...c, cap: 0 }));
  const sub = { current_topic: "video-editing/cutting", topic_defaults: { review_every: 100000 } }; // a fresh subject: the fake words of web-development are used up
  set({ ...sub, no_daily_cap: true, daily_caps: zero });
  const r = await runCycle({ mock: true, maxPerRun: 3 });
  assert.equal(r.published, 3, "words were written although every cap is 0");
  set({ ...sub, daily_caps: zero });
  assert.equal((await runCycle({ mock: true, maxPerRun: 3 })).published, 0, "cap 0 still stops when the switch is off");
});
test("three AIs write: the words are shared between three different companies, least-used first", async () => {
  const { Pool } = await import("./providers.mjs");
  const { mockModel } = await import("./mock.mjs");
  const { writeShortBatch } = await import("./short.mjs");
  const rows = ["A", "B", "C"].map((c) => ({ service: "mock", model: `m-${c}`, company: `Co${c}`, role: ["writer", "checker", "list"], daily_limit: 100 }));
  const pool = new Pool(rows, { mock: mockModel, dryRun: true, balance: true });
  const d = { id: "web-development", en: "Web Development" }, s = { id: "frontend", en: "Frontend" };
  const picks = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf"].map((term, i) => ({ domain: d, sub: s, term, id: `w-aaaaaaa${i}` }));
  const out = await writeShortBatch(pool, picks);
  assert.equal(out.length, 7);
  assert.equal(new Set(out.map((r) => r.writer.company)).size, 3, "all three companies wrote");
  assert.deepEqual(out.map((r) => r.item.term).sort(), picks.map((p) => p.term).sort());
});

test("hundreds of words in one run: shared out in requests of at most 15 words, all AIs take turns", async () => {
  const { Pool } = await import("./providers.mjs");
  const { mockModel } = await import("./mock.mjs");
  const { writeShortBatch } = await import("./short.mjs");
  const rows = ["A", "B", "C"].map((c) => ({ service: "mock", model: `m-${c}`, company: `Co${c}`, role: ["writer"], daily_limit: 1000 }));
  const pool = new Pool(rows, { mock: mockModel, dryRun: true, balance: true });
  const d = { id: "web-development", en: "Web Development" }, s = { id: "frontend", en: "Frontend" };
  const picks = Array.from({ length: 200 }, (_, i) => ({ domain: d, sub: s, term: `Word${i}`, id: `w-x${String(i).padStart(7, "0")}` }));
  const out = await writeShortBatch(pool, picks);
  assert.equal(out.length, 200);
  assert.equal(new Set(out.map((r) => r.writer.company)).size, 3);
  const mine = Object.entries(pool.used).filter(([k]) => k.startsWith("mock/m-")).map(([, n]) => n);
  assert.equal(mine.reduce((a, b) => a + b, 0), Math.ceil(200 / 15), "requests of at most 15 words");
  assert.ok(Math.max(...mine) - Math.min(...mine) <= 1, `the AIs take equal turns ${JSON.stringify(mine)}`);
});

test("a word list cut off in the middle still gives every term written out in full", async () => {
  const { extractTerms } = await import("./providers.mjs");
  assert.deepEqual(extractTerms('{"terms":["Murder","Theft"]}'), ["Murder", "Theft"]);
  assert.deepEqual(extractTerms('{\n"terms": [\n"Murder",\n"Theft",\n"Assault or crim'), ["Murder", "Theft"]);
  assert.throws(() => extractTerms(""), /no JSON/);
});

test("a popular topic is not closed by one empty word list, only after 3 runs in a row without a word", async () => {
  const { saveProgress } = await import("./lib.mjs");
  const key = "photo-editing/retouching";
  set({ current_topic: key, topic_defaults: { review_every: 100000 }, topic_rules: { [key]: { mode: "popular", target: 100 } } });
  writeJson(P.pause, { paused: false, reason: "", at: "" });
  const p0 = loadProgress();
  // closed the OLD way (one empty list, no popular_fails): opened again
  p0.done_topics = [...p0.done_topics.filter((k) => k !== key), key]; p0.exhausted[key] = ["*"]; delete p0.popular_fails;
  saveProgress(p0);
  globalThis.__mockNoSource = /./; // nothing is ever published
  try {
    for (let i = 1; i <= 3; i++) {
      const r = await runCycle({ mock: true, maxPerRun: 5 });
      const p = loadProgress();
      assert.equal(p.done_topics.includes(key), i === 3, `run ${i}: ${JSON.stringify({ r, f: p.popular_fails, e: p.exhausted[key] })}`);
    }
    assert.equal(loadProgress().popular_fails[key], 3);
    assert.ok(workflowCountsListedAsMoved(), "the hourly workflow goes on after an empty list of a popular topic");
    await runCycle({ mock: true, maxPerRun: 5 });
    assert.ok(loadProgress().done_topics.includes(key), "closed the new way: stays closed");
  } finally { delete globalThis.__mockNoSource; }
});

test("a model that keeps failing today is tried after the working ones", async () => {
  const { Pool } = await import("./providers.mjs");
  const rows = ["A", "B"].map((c) => ({ service: "mock", model: `sick-${c}`, company: `Co${c}`, role: ["list"], daily_limit: 100 }));
  const pool = new Pool(rows, { dryRun: true, balance: true });
  pool.used["mock/sick-A"] = 4; pool.failed["mock/sick-A"] = 4; // A: 4 calls today, all failed
  pool.used["mock/sick-B"] = 10; pool.failed["mock/sick-B"] = 1;
  assert.deepEqual(pool.available("list").map((r) => r.model), ["sick-B", "sick-A"]);
});

test("a Hindi meaning with letters of another script (e.g. Korean) is rejected for new words", () => {
  const t = tax();
  const w = { id: "w-aaaaaaaa", term: "WebAssembly", letter: "W", slug: "webassembly", pronunciation_hi: "वेबअसेंबली", field_meaning: { hi: "브라우저 में बाइनरी कोड चलाने का फॉर्मेट।" }, kind: { en: "format", hi: "फॉर्मेट" }, status: "published" };
  assert.ok(codeCheck(w, { domain: "web-development", subtopic: "frontend", taxonomy: t }).some((m) => /another script/.test(m)));
  assert.deepEqual(codeCheck({ ...w, field_meaning: { hi: "browser में binary code चलाने का format।" } }, { domain: "web-development", subtopic: "frontend", taxonomy: t }), []);
});

test("words without a source page are held at once and do NOT trigger the pause rule", async () => {
  set({ current_topic: "photo-editing/layers", topic_defaults: { review_every: 100000 } });
  writeJson(P.pause, { paused: false, reason: "", at: "" });
  globalThis.__mockNoSource = /(alpha|beta|gamma|delta|zeta|eta)$/i; // 6 of the 7 fake words of every letter have no source
  try {
    const r = await runCycle({ mock: true, maxPerRun: 60 });
    assert.ok(r.noSource > r.published, `most words had no source: ${JSON.stringify(r)}`);
    assert.equal(r.paused, false, "no pause for missing sources");
    assert.equal(readJson(P.pause).paused, false);
    const held = fs.readdirSync(P.held).map((f) => readJson(path.join(P.held, f))).filter((h) => h.subtopic === "layers");
    assert.ok(held.length >= r.noSource && held.every((h) => /no trusted source/.test(h.hold_reason)), "held at once, with the reason");
  } finally { delete globalThis.__mockNoSource; }
});

test("source first: a term without a source page is held BEFORE writing and costs no AI writer call", async () => {
  const { ledgerRead } = await import("./lib.mjs");
  set({ current_topic: "photo-editing/cropping", topic_defaults: { review_every: 100000 } });
  writeJson(P.pause, { paused: false, reason: "", at: "" });
  const writerCalls = () => ledgerRead().filter((e) => e.kind === "call" && e.role === "writer").length;
  globalThis.__mockNoSource = /./; // no term has a page
  try {
    const before = writerCalls();
    const r = await runCycle({ mock: true, maxPerRun: 10 });
    assert.ok(r.held > 0 && r.noSource === r.held && r.published === 0, JSON.stringify(r));
    assert.equal(writerCalls(), before, "no writer call was spent on words that could never be published");
    globalThis.__mockNoSource = /(alpha|beta)$/i; // some terms have a page: only those are written, and they are published
    const r2 = await runCycle({ mock: true, maxPerRun: 10 });
    assert.ok(r2.published > 0 && writerCalls() > before, JSON.stringify(r2));
  } finally { delete globalThis.__mockNoSource; }
});

test("a letter at its minimum whose words keep failing is closed after 3 rounds, so the topic can finish", async () => {
  set({ current_topic: "video-editing/color", topic_defaults: { review_every: 100000 }, topic_rules: { "video-editing/color": { min: 0, max: 20 } } });
  writeJson(P.pause, { paused: false, reason: "", at: "" });
  globalThis.__mockNoSource = /./; // no source for any word: nothing is ever published
  try {
    let r;
    for (let i = 0; i < 3; i++) r = await runCycle({ mock: true, maxPerRun: 26 });
    const p = loadProgress();
    assert.ok(p.done_topics.includes("video-editing/color"), `topic finished: ${JSON.stringify(p.exhausted["video-editing/color"])}`);
    assert.equal(r.topicDone, true);
    assert.ok(r.picked > 0);
  } finally { delete globalThis.__mockNoSource; }
});

test("a letter whose words all have no source is counted once per run (saved right after the source check, not twice)", async () => {
  set({ current_topic: "video-editing/color", topic_defaults: { review_every: 100000 }, topic_rules: { "video-editing/color": { min: 0, max: 20 } } });
  writeJson(P.pause, { paused: false, reason: "", at: "" });
  const p0 = loadProgress();
  p0.letter_fails = {}; p0.exhausted = {}; p0.done_topics = (p0.done_topics ?? []).filter((k) => k !== "video-editing/color");
  const { saveProgress } = await import("./lib.mjs");
  saveProgress(p0);
  globalThis.__mockNoSource = /./;
  try {
    await runCycle({ mock: true, maxPerRun: 26 });
    const fails = loadProgress().letter_fails?.["video-editing/color"] ?? {};
    const vals = Object.values(fails);
    assert.ok(vals.length > 0 && vals.every((n) => n === 1), JSON.stringify(fails));
  } finally { delete globalThis.__mockNoSource; }
});

test("a busy source site (HTTP 429) neither holds the word nor counts a try", async () => {
  set({ current_topic: "video-editing/audio", topic_defaults: { review_every: 100000 } });
  writeJson(P.pause, { paused: false, reason: "", at: "" });
  globalThis.__mockNoSource = /./; // every lookup fails, with a 429
  try {
    globalThis.__mockNoSourceReason = "no trusted source: no MDN page for this term; Wikipedia HTTP 429";
    const r = await runCycle({ mock: true, maxPerRun: 10 });
    assert.equal(r.held, 0, JSON.stringify(r));
    assert.equal(r.paused, false);
    const q = readJson(path.join(P.queue, "video-editing__audio.json"), []);
    assert.ok(q.length > 0 && q.every((e) => !e.tries), "still queued, no try counted");
  } finally { delete globalThis.__mockNoSource; delete globalThis.__mockNoSourceReason; }
});

test("a share left unwritten because a free limit ran out does not count against its letters", async () => {
  set({ current_topic: "video-editing/cutting", topic_defaults: { review_every: 100000 }, topic_rules: { "video-editing/cutting": { min: 0, max: 20 } } });
  writeJson(P.pause, { paused: false, reason: "", at: "" });
  const p0 = loadProgress();
  p0.letter_fails = {}; p0.done_topics = (p0.done_topics ?? []).filter((k) => k !== "video-editing/cutting");
  const { saveProgress } = await import("./lib.mjs");
  saveProgress(p0);
  globalThis.__mockWriterBudget = 1; // 26 picks = 2 shares: the first is written, the second hits a 429
  try {
    await runCycle({ mock: true, maxPerRun: 26 });
    const fails = loadProgress().letter_fails?.["video-editing/cutting"] ?? {};
    const written = new Set(loadWords().filter((x) => x.domain === "video-editing" && x.w.subtopic === "cutting").map((x) => x.w.letter));
    for (const l of Object.keys(fails)) assert.ok(written.has(l) || fails[l] === 0, `letter ${l} was never written but got a fail`);
    assert.ok(Object.keys(fails).length === 0 || [...Object.keys(fails)].every((l) => written.has(l)));
  } finally { delete globalThis.__mockWriterBudget; }
});

test("a letter below its minimum is counted too, and closed only after 4 empty rounds (not 3)", async () => {
  set({ current_topic: "video-editing/color", topic_defaults: { review_every: 100000 }, topic_rules: { "video-editing/color": { min: 1000, max: 2000 } } });
  writeJson(P.pause, { paused: false, reason: "", at: "" });
  const p0 = loadProgress();
  p0.letter_fails = {}; p0.exhausted = {}; p0.done_topics = (p0.done_topics ?? []).filter((k) => k !== "video-editing/color");
  const { saveProgress } = await import("./lib.mjs");
  saveProgress(p0);
  globalThis.__mockNoSource = /./;
  try {
    const { saveProgress: save } = await import("./lib.mjs");
    const seeded = async (n) => { // every letter already has n empty rounds; one more round
      const p = loadProgress(); p.letter_fails = { "video-editing/color": Object.fromEntries([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((l) => [l, n])) };
      p.exhausted = {}; p.done_topics = (p.done_topics ?? []).filter((k) => k !== "video-editing/color"); save(p);
      await runCycle({ mock: true, maxPerRun: 26 });
      return (loadProgress().exhausted["video-editing/color"] ?? []).length;
    };
    const at4 = await seeded(2), at5 = await seeded(3);
    assert.ok(at5 > at4, `a below-minimum letter closes on its 4th empty round, not before (${at4} closed after 3, ${at5} after 4)`);
  } finally { delete globalThis.__mockNoSource; }
});

function workflowCountsListedAsMoved() {
  return /r\.topicDone\|\|r\.listed/.test(readFileSync(".github/workflows/hourly-cycle.yml", "utf8"));
}

test("a run with no published word restarts itself when the review moved on (progress.json changed)", () => {
  const y = readFileSync(".github/workflows/hourly-cycle.yml", "utf8");
  assert.match(y, /diff --name-only "\$START_SHA" HEAD -- content\/settings\/progress\.json[\s\S]{0,200}MORE=yes/);
});

test("list requests share a time budget: out of budget, fill is not called and the run still returns (so progress gets saved)", async () => {
  const { pickShort } = await import("./topic.mjs");
  set({ current_topic: "" });
  let calls = 0;
  const fill = Object.assign(async () => { calls++; return 0; }, { many: async () => { calls++; return {}; } });
  const r = await pickShort({ taxonomy: tax(), settings: readJson(P.settings), progress: { done_topics: [], exhausted: {} }, maxTotal: 5, fill, fillBudgetMs: 0 });
  assert.equal(calls, 0);
  assert.ok(Array.isArray(r.picks));
  assert.equal(r.exhausted.length, 0); // nothing is closed just because time ran out
});

test("a letter with one no-source word and another still to write is counted at once (a cut-off run must not lose the count)", async () => {
  set({ current_topic: "photo-editing/color", topic_defaults: { review_every: 100000 }, topic_rules: { "photo-editing/color": { min: 1000, max: 2000 } } });
  writeJson(P.pause, { paused: false, reason: "", at: "" });
  const p0 = loadProgress();
  p0.letter_fails = {}; p0.exhausted = {}; p0.done_topics = (p0.done_topics ?? []).filter((k) => k !== "photo-editing/color");
  const { saveProgress } = await import("./lib.mjs");
  saveProgress(p0);
  globalThis.__mockNoSource = /[aeiou]{2}|e$/i; // some terms have no source, the others are kept and then the writers hit a limit
  globalThis.__mockWriterBudget = 0;
  try {
    await runCycle({ mock: true, maxPerRun: 52 });
    const fails = loadProgress().letter_fails?.["photo-editing/color"] ?? {};
    assert.ok(Object.values(fails).length > 0, "fails were saved before the writing step: " + JSON.stringify(fails));
  } finally { delete globalThis.__mockNoSource; delete globalThis.__mockWriterBudget; }
});


test("a topic with no published word is finished once 8 letters gave up", () => {
  const rules = { mode: "letters", min: 5, max: 20, target: 520 };
  const none = { by: Object.fromEntries([..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((l) => [l, 0])), total: 0 };
  assert.equal(topicFinished(rules, none, [..."ABCDEFG"]), false);
  assert.equal(topicFinished(rules, none, [..."ABCDEFGH"]), true);
  assert.equal(topicFinished(rules, { ...none, total: 3 }, [..."ABCDEFGH"]), false);
});
