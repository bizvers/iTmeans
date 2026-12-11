// "Contribute" without the page open (user's decision, 10 Dec 2026): readers who chose "keep going" saved their own Gemini key,
// LOCKED in their browser with config/contrib-public-key.txt, in Firestore contrib_keys/{uid}. Here the hourly cycle opens each
// key with the private key (GitHub secret CONTRIB_PRIVATE_KEY), lets that reader's AI write detail for short words, code-checks
// it (one rewrite with the objections, as on the page) and puts it in content/prewritten/<domain>__<subtopic>__contrib.json.
// prewritten.mjs then checks it with two companies other than Google, like every full word.
// A key is only ever held in memory: never written to a file, the ledger or the log. Limits: each reader's daily cap (shared
// with the page, content/settings/contrib-count.json) and a few words per key per run, so many readers take turns.
// Needs FIREBASE_SERVICE_ACCOUNT and CONTRIB_PRIVATE_KEY; without them it prints a note and does nothing.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { P, REPO, readJson } from "./lib.mjs";
import { extractJson } from "./providers.mjs";
import { codeCheck, detailQualityCheck } from "./checks.mjs";
import { merge, shortWords } from "./expand.mjs";
import { token, plain, contributorHash, writeFiles, noteStatus, COUNT, DIR } from "../../scripts/pull-contributions.mjs";

const say = (o) => { console.log(JSON.stringify(o)); noteStatus("writers", o); };

export const MODELS = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const FIELDS = ["term", "level", "term_hi", "literal_meaning", "field_meaning_en", "effect", "effect_flow", "usage", "example", "caution", "related"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lower = (t) => String(t).toLowerCase();
export class KeyError extends Error { constructor(kind, msg) { super(msg); this.kind = kind; } } // kind: "bad-key" | "limit" | "other"

export const unlock = (enc, pem) => crypto.privateDecrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(enc, "base64")).toString("utf8");

/** One Gemini request with the reader's key. Returns {text, model}. The key goes in a header, so no error message carries it. */
export async function askGemini(key, prompt, start = 0, fetchImpl = fetch) {
  for (let i = start; i < MODELS.length; i++) {
    let r;
    try {
      r = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${MODELS[i]}:generateContent`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.4 } }),
        signal: AbortSignal.timeout(120000),
      });
    } catch (e) { throw new KeyError("other", `network: ${e.name}`); }
    if (r.status === 404) continue;
    if (r.status === 429) throw new KeyError("limit", "429");
    if ([400, 401, 403].includes(r.status)) throw new KeyError("bad-key", String(r.status));
    if (!r.ok) throw new KeyError("other", String(r.status));
    const j = await r.json();
    return { text: (j.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join(""), model: MODELS[i] };
  }
  throw new KeyError("other", "no model");
}

const prompt = (domain, sub, words, objections = "") => {
  const terms = words.map((w) => `- "${w.term}" (Hindi pronunciation: ${w.pronunciation_hi}; Hindi meaning: ${w.field_meaning.hi})`).join("\n");
  return fs.readFileSync(path.join(REPO, "agent/prompts/write-full.md"), "utf8")
    .replaceAll("{{domain}}", () => domain.en).replaceAll("{{subtopic}}", () => sub.en)
    .replaceAll("{{terms}}", () => terms).replaceAll("{{objections}}", () => objections);
};
const parse = (t) => { try { return extractJson(t).entries ?? []; } catch { return []; } };

/** Topics with words ready for detail that nobody is writing yet: [{domain, sub, words: [w]}], in random order. */
export function openTopics(taxonomy, waitingIds) {
  const tries = readJson(path.join(REPO, "content/settings/expand-tries.json"), {});
  const out = [];
  for (const d of taxonomy.domains.filter((x) => x.active !== false))
    for (const s of d.subtopics ?? []) {
      const words = shortWords(d.id, s.id, tries).map((x) => x.w).filter((w) => !waitingIds.has(w.id));
      if (words.length) out.push({ domain: d, sub: s, words });
    }
  return out.sort(() => Math.random() - 0.5);
}

/**
 * Lets one reader's key write up to `budget` words. Returns {entries: {file: [entry]}, sent, status}.
 * `take` hands out the next group of words (shared by all keys of the run, so two keys never write the same word).
 */
export async function writeWithKey(key, { hash, budget, take, taxonomy, ask = askGemini, gapMs = 4000 }) {
  const entries = {}; let sent = 0, written = 0, status = "ok", model = 0, error = "";
  const reasons = new Map(); // why entries failed the code check: the report shows the commonest
  const call = async (p) => { const r = await ask(key, p, model); model = MODELS.indexOf(r.model); await sleep(gapMs); return r; };
  try {
    while (sent < budget) {
      // nothing passes at all: stop, so a fault of ours does not use up the reader's AI limit
      if (written >= 15 && sent === 0) { error = `nothing passed the code check: ${[...reasons].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r, n]) => `${r} (${n})`).join("; ")}`; break; }
      const g = take(Math.min(5, budget - sent));
      if (!g) break;
      const { domain, sub, words } = g;
      const check = (w, e) => {
        if (!e) return ["no entry"];
        const word = merge(w, e);
        return [...codeCheck(word, { domain: domain.id, subtopic: sub.id, taxonomy, isNew: false }), ...detailQualityCheck(word)];
      };
      const first = await call(prompt(domain, sub, words));
      const by = new Map(parse(first.text).map((e) => [lower(e.term), e]));
      for (const w of words) {
        let e = by.get(lower(w.term)), bad = check(w, e), used = first.model;
        if (bad.length) { // one rewrite with the objections, like the hourly cycle and the page
          const again = await call(prompt(domain, sub, [w], `A checker objected to your previous version of this entry. Fix these: ${bad.join("; ")}\nYour previous version: ${JSON.stringify(e ?? {})}`));
          e = parse(again.text)[0]; bad = check(w, e); used = again.model;
        }
        written++;
        if (bad.length) { for (const b of bad) { const k = String(b).slice(0, 80); reasons.set(k, (reasons.get(k) ?? 0) + 1); } continue; }
        const clean = Object.fromEntries(FIELDS.filter((f) => f in e).map((f) => [f, e[f]]));
        (entries[`${domain.id}__${sub.id}__contrib.json`] ??= []).push({ id: w.id, ...clean, term: w.term, _writer: `contrib-${hash}/google-ai-studio/${used}` });
        sent++;
      }
    }
  } catch (err) {
    if (!(err instanceof KeyError)) throw err;
    status = err.kind === "other" ? "ok" : err.kind;
    error ||= `${err.kind}: ${String(err.message).slice(0, 100)}`;
  }
  return { entries, sent, status, written, ...(error ? { error } : {}) };
}

async function main() {
  const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT, pem = process.env.CONTRIB_PRIVATE_KEY;
  if (!raw || !pem) { say({ note: "FIREBASE_SERVICE_ACCOUNT or CONTRIB_PRIVATE_KEY not set; saved keys not used", sent: 0 }); return; }
  const settings = readJson(P.settings, {});
  if (settings.stop_all || readJson(P.pause, { paused: false }).paused) { say({ note: "stop all / paused", sent: 0 }); return; }
  const deadline = Date.now() + Number(arg("minutes", 10)) * 60000;
  const perRun = Number(arg("per-key", 20)), perUser = settings.contribute?.per_user_daily ?? 100, total = settings.contribute?.total_daily ?? 1000;
  const sa = JSON.parse(raw), H = { authorization: `Bearer ${await token(sa)}` };
  const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;
  const r = await fetch(`${base}/contrib_keys?pageSize=300`, { headers: H });
  if (!r.ok) throw new Error(`Firestore answered ${r.status}`);
  const date = new Date().toISOString().slice(0, 10);
  try { crypto.createPrivateKey(pem); } catch { say({ note: "CONTRIB_PRIVATE_KEY is not a valid private key (check the GitHub secret: whole text, BEGIN to END lines)", sent: 0 }); return; }
  const all = ((await r.json()).documents ?? []).map((d) => ({ name: d.name, uid: d.name.split("/").pop(), ...plain(d.fields), on: d.fields?.on?.booleanValue === true }));
  const keys = all.filter((k) => k.on && k.status !== "bad-key" && !(k.status === "limit" && k.day === date)).sort(() => Math.random() - 0.5);
  const counts = (() => { const c = readJson(COUNT, {}); return c.date === date ? c : { date, total: 0, by: {} }; })();
  const taxonomy = readJson(P.taxonomy);
  const waiting = new Set(fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith(".json")).flatMap((f) => (readJson(path.join(DIR, f), {}).entries ?? []).map((e) => e.id)) : []);
  const topics = openTopics(taxonomy, waiting);
  const take = (n) => { // the next n words of one topic; a topic is used up word by word
    while (topics.length && !topics[0].words.length) topics.shift();
    if (!topics.length || Date.now() > deadline) return null;
    const t = topics[0], words = t.words.splice(0, n);
    topics.push(topics.shift()); // the next group comes from another topic
    return { domain: t.domain, sub: t.sub, words };
  };
  const report = [];
  for (const k of keys) {
    if (Date.now() > deadline || counts.total >= total) break;
    const hash = contributorHash(k.uid), left = Math.min(perRun, perUser - (counts.by[hash] ?? 0), total - counts.total);
    if (left <= 0) continue;
    let key;
    // a key that will not open is OUR problem (the secret, or a page built with another public key), not the reader's:
    // it is reported, never marked "bad-key" (that would stop the reader's key for good)
    try { key = unlock(k.enc, pem); } catch (e) { report.push({ hash, status: "unlock-failed", sent: 0, error: String(e.message).slice(0, 120) }); continue; }
    const out = await writeWithKey(key, { hash, budget: left, take, taxonomy });
    key = null;
    writeFiles(out.entries);
    counts.by[hash] = (counts.by[hash] ?? 0) + out.sent; counts.total += out.sent;
    fs.writeFileSync(COUNT, JSON.stringify(counts, null, 1) + "\n");
    const sentToday = (k.day === date ? Number(k.sent ?? 0) : 0) + out.sent;
    await patch(base, H, k.name, { status: out.status, day: date, sent: sentToday });
    report.push({ hash, status: out.status, sent: out.sent, written: out.written, ...(out.error ? { error: out.error } : {}) });
  }
  say({ keys_saved: all.length, keys_used: keys.length, skipped: all.length - keys.length, topics_open: topics.length,
    sent: report.reduce((a, x) => a + x.sent, 0), today: counts.total, report });
}

async function patch(base, H, name, fields) {
  const f = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, typeof v === "number" ? { integerValue: String(v) } : { stringValue: String(v) }]));
  const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${k}`).join("&");
  const url = `https://firestore.googleapis.com/v1/${name}?${mask}`;
  const r = await fetch(url, { method: "PATCH", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify({ fields: f }) }).catch(() => null);
  if (!r?.ok) console.error(`status not saved (${r?.status ?? "network"})`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => { say({ note: `saved keys not used: ${e.message}`, sent: 0 }); });
}
