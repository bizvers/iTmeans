// Saved (locked) contributor keys: unlocking, writing with a fake Gemini, one rewrite, limits. Scratch copy only.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const real = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "itmeans-contrib-"));
for (const d of ["content/taxonomy", "content/settings", "agent/prompts", "config"]) fs.cpSync(path.join(real, d), path.join(tmp, d), { recursive: true });
process.env.ITMEANS_ROOT = tmp;
const { unlock, writeWithKey, KeyError } = await import("./contrib-writers.mjs");
const { readJson, P } = await import("./lib.mjs");

const w = (term, id) => ({ id, term, domain: "web-development", subtopic: "frontend", letter: term[0], slug: term.toLowerCase(), status: "published",
  pronunciation_hi: "नमूना", field_meaning: { hi: "जाँच के लिए नमूना।" }, kind: { en: "term", hi: "शब्द" }, source_url: "https://en.wikipedia.org/wiki/X" });
const entry = (term, effectHi = "काम आसान और साफ़ होता है।") => ({ term, level: "basic", term_hi: null, literal_meaning: { hi: "शब्दों का सीधा मतलब।", en: "the plain meaning of the words" },
  field_meaning_en: "A sample thing made for testing.", effect: { hi: effectHi, en: "Work becomes easier and cleaner." },
  effect_flow: [{ hi: "पहला कदम", en: "First step" }, { hi: "दूसरा कदम", en: "Second step" }, { hi: "तीसरा कदम", en: "Third step" }],
  usage: { hi: "रोज़ के काम में।", en: "In daily work." }, example: { hi: "टीम ने इसे वेबसाइट में लगाया।", en: "The team added it to the website." },
  caution: { hi: "ज़्यादा इस्तेमाल न करें।", en: "Do not overuse it." }, related: ["Alpha thing", "Beta thing"] });

test("a key locked like the page does (RSA-OAEP SHA-256) opens only with the private key", async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pub = await crypto.webcrypto.subtle.importKey("spki", publicKey.export({ type: "spki", format: "der" }), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const enc = Buffer.from(await crypto.webcrypto.subtle.encrypt({ name: "RSA-OAEP" }, pub, new TextEncoder().encode("AIza-test"))).toString("base64");
  assert.equal(unlock(enc, privateKey.export({ type: "pkcs8", format: "pem" })), "AIza-test");
  const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  assert.throws(() => unlock(enc, other));
});

test("writing with a reader's key: a bad entry is rewritten once, the budget is kept, the label holds only a hash", async () => {
  const taxonomy = readJson(P.taxonomy);
  const domain = taxonomy.domains.find((d) => d.id === "web-development"), sub = domain.subtopics.find((s) => s.id === "frontend");
  const pool = [w("Knob", "w-aaaaaaa1"), w("Lever", "w-aaaaaaa2"), w("Pulley", "w-aaaaaaa3")];
  const take = (n) => { const words = pool.splice(0, n); return words.length ? { domain, sub, words } : null; };
  const prompts = [];
  const ask = async (key, p) => {
    assert.equal(key, "AIza-test");
    prompts.push(p);
    const terms = [...p.matchAll(/^- "(.+?)" \(Hindi/gm)].map((m) => m[1]);
    const retry = p.includes("objected");
    return { model: "gemini-3.5-flash", text: JSON.stringify({ entries: terms.map((t) => entry(t, t === "Lever" && !retry ? "असर 5 गुना होता है।" : undefined)) }) };
  };
  const out = await writeWithKey("AIza-test", { hash: "abc123abc123", budget: 2, take, taxonomy, ask, gapMs: 0 });
  assert.equal(out.sent, 2);
  assert.equal(out.status, "ok");
  const list = out.entries["web-development__frontend__contrib.json"];
  assert.deepEqual(list.map((e) => e.term), ["Knob", "Lever"]);
  assert.equal(list[0]._writer, "contrib-abc123abc123/google-ai-studio/gemini-3.5-flash");
  assert.equal(prompts.length, 2); // the group, then one rewrite for Lever (it had a number in "effect")
  assert.ok(!JSON.stringify(out).includes("AIza-test")); // the key never ends up in what is saved
});

test("a key Google refuses stops at once and is reported as bad", async () => {
  const taxonomy = readJson(P.taxonomy);
  const domain = taxonomy.domains.find((d) => d.id === "web-development"), sub = domain.subtopics.find((s) => s.id === "frontend");
  const take = () => ({ domain, sub, words: [w("Knob", "w-aaaaaaa1")] });
  const out = await writeWithKey("x", { hash: "h", budget: 20, take, taxonomy, ask: async () => { throw new KeyError("bad-key", "403"); }, gapMs: 0 });
  assert.deepEqual([out.sent, out.status], [0, "bad-key"]);
});
