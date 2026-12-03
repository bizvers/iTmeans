// Shared helpers: paths, JSON files, settings, ledger. No secrets are ever read or written here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { allWords, putWord, removeWord, hasSlug, countIn, slugsIn, wordsIn } from "./words-store.mjs";

// ITMEANS_ROOT lets tests and mock runs work in a scratch copy instead of the real content.
export const REPO = process.env.ITMEANS_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const P = {
  taxonomy: path.join(REPO, "content/taxonomy/taxonomy.json"),
  settings: path.join(REPO, "content/settings/settings.json"),
  pause: path.join(REPO, "content/settings/pause.json"), // written by the pause rule (check 6); clear it in the admin page to resume
  progress: path.join(REPO, "content/settings/progress.json"), // written ONLY by the cycle: finished topics, letters with no more words, review state
  suggestions: path.join(REPO, "content/settings/suggestions.json"), // written by the cycle: 5 new topic names after a topic is finished; the admin approves
  words: path.join(REPO, "content/words"),
  held: path.join(REPO, "content/held"),
  queue: path.join(REPO, "content/queue"),
  ledger: path.join(REPO, "content/ledger"),
  ui: path.join(REPO, "content/ui"),
  translations: path.join(REPO, "content/translations"),
  models: path.join(REPO, "config/models.json"),
  prompts: path.join(REPO, "agent/prompts"),
};

export const readJson = (f, fallback) => {
  try { return JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, "")); }
  catch (e) { if (fallback !== undefined) return fallback; throw e; }
};
export const writeJson = (f, data) => {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(data, null, 2) + "\n", "utf8");
};

export const today = (d = new Date()) => d.toISOString().slice(0, 10);

export const EMPTY_PROGRESS = { done_topics: [], exhausted: {}, reviewed: {}, review_job: null, total_published: 0 };
export const loadProgress = () => ({ ...EMPTY_PROGRESS, ...readJson(P.progress, {}) });
export const saveProgress = (p) => writeJson(P.progress, p);

/** Ledger: one JSON object per line, per day. Entries: {t, kind, ...}. */
export function ledgerAppend(entry, date = today()) {
  fs.mkdirSync(P.ledger, { recursive: true });
  fs.appendFileSync(path.join(P.ledger, `${date}.jsonl`), JSON.stringify({ t: new Date().toISOString(), ...entry }) + "\n", "utf8");
}
export function ledgerRead(date = today()) {
  const f = path.join(P.ledger, `${date}.jsonl`);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

export function slugify(term) {
  return term.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

// ---------------------------------------------------------------- same-word key (stops "JS" / "JavaScript", "Closure" / "Closures", "Node.js" / "NodeJS")
const KEEP = new Set(["https", "bus", "gas", "alias", "canvas", "redis", "css", "cors", "axios", "express"]); // end in "s" but are not plurals
const ALIAS = { js: "javascript", ts: "typescript", golang: "go", py: "python", rb: "ruby", rs: "rust", kt: "kotlin", cs: "csharp", cpp: "cpp" };
/** A plain key for "is this the same word?": lower case, no brackets/punctuation, "++" and "#" kept, short names expanded, plural cut. */
export function canon(term) {
  let t = String(term ?? "").toLowerCase().replace(/\(.*?\)/g, " ").replace(/\+\+/g, "pp").replace(/#/g, "sharp").replace(/[^a-z0-9]+/g, "");
  if (ALIAS[t]) t = ALIAS[t];
  if (t.length > 3 && !KEEP.has(t)) {
    if (t.endsWith("ies")) t = t.slice(0, -3) + "y";
    else if (t.endsWith("sses")) t = t.slice(0, -2);
    else if (t.endsWith("s") && !/(ss|us|is)$/.test(t)) t = t.slice(0, -1);
  }
  return t;
}
/** Keys of every word already used in a subject (published = file names in all its topics, held, and queued). */
export function usedKeys(domain, withQueue = false) {
  const keys = new Set();
  const dd = path.join(P.words, domain);
  if (fs.existsSync(dd)) for (const s of fs.readdirSync(dd)) {
    if (fs.statSync(path.join(dd, s)).isDirectory()) for (const slug of slugsIn(P.words, domain, s)) keys.add(canon(slug));
  }
  if (fs.existsSync(P.held)) for (const f of fs.readdirSync(P.held)) if (f.startsWith(`${domain}__`) && f.endsWith(".json")) keys.add(canon(f.slice(domain.length + 2, -5)));
  if (withQueue && fs.existsSync(P.queue)) for (const f of fs.readdirSync(P.queue)) if (f.startsWith(`${domain}__`) && f.endsWith(".json")) for (const q of readJson(path.join(P.queue, f), [])) keys.add(canon(q.term));
  return keys;
}

// ---------------------------------------------------------------- permanent word IDs
// Every word (published, queued or held) has ONE id that never changes, even if its slug, subtopic or term is edited.
// Only code makes ids; AI models and CMS users never type one. Alphabet has no l, o, 0, 1 (hard to tell apart).
export const ID_RE = /^w-[a-km-np-z2-9]{8}$/;
const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

/** New id that is not in `taken`; adds it to `taken`. */
export function newId(taken) {
  for (;;) {
    const b = crypto.randomBytes(8);
    const id = "w-" + [...b].map((x) => ALPHABET[x % 32]).join("");
    if (!taken.has(id)) { taken.add(id); return id; }
  }
}

const jsonFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => path.join(dir, f)) : []);

/** Every published/held-status word file: [{file, w}] (all domains in the folder, active or not). */
export function loadWords() {
  return allWords(P.words).map(({ file, domain, sub, w }) => ({ file, domain, sub, w })); // pack lines and loose files (words-store.mjs)
}
// Saving / removing / asking about words goes through words-store.mjs, bound to the words folder:
export const saveWord = (w) => putWord(P.words, w);
export const deleteWord = (domain, sub, slug) => removeWord(P.words, domain, sub, slug);
export const wordExists = (domain, sub, slug) => hasSlug(P.words, domain, sub, slug);
export const wordCountIn = (domain, sub) => countIn(P.words, domain, sub);
export const wordsInTopic = (domain, sub) => wordsIn(P.words, domain, sub);
/** Queue files: [{file, domain, sub, entries}] */
export function loadQueues() {
  return jsonFiles(P.queue).map((file) => {
    const [domain, sub] = path.basename(file, ".json").split("__");
    return { file, domain, sub, entries: readJson(file, []) };
  });
}
/** Held records: [{file, h}] */
export const loadHeld = () => jsonFiles(P.held).map((file) => ({ file, h: readJson(file) }));

export function takenIds() {
  const ids = new Set();
  for (const { w } of loadWords()) if (w.id) ids.add(w.id);
  for (const q of loadQueues()) for (const e of q.entries) if (e.id) ids.add(e.id);
  for (const { h } of loadHeld()) if (h.id) ids.add(h.id);
  return ids;
}

/** Gives an id to every word, queue entry and held record that lacks one. Returns how many were added. */
export function assignMissingIds({ write = true } = {}) {
  const taken = takenIds();
  let n = 0;
  for (const x of loadWords()) if (!x.w.id) { x.w = { id: newId(taken), ...x.w }; n++; if (write) saveWord(x.w); }
  for (const q of loadQueues()) {
    let changed = false;
    q.entries = q.entries.map((e) => { if (e.id) return e; changed = true; n++; return { id: newId(taken), ...e }; });
    if (changed && write) writeJson(q.file, q.entries);
  }
  for (const x of loadHeld()) if (!x.h.id) { x.h = { id: newId(taken), ...x.h }; n++; if (write) writeJson(x.file, x.h); }
  return n;
}

export function removeFromQueue(domain, sub, id) {
  const f = path.join(P.queue, `${domain}__${sub}.json`);
  const q = readJson(f, null);
  if (q) writeJson(f, q.filter((e) => e.id !== id));
}

/**
 * Turns the writer's "related" list (English terms, or old-style slugs) into permanent ids.
 * Order of lookup (same domain only): published word -> queued term -> held word -> NEW queue entry in this subtopic.
 * With write=false nothing is saved (dry runs), but ids are still returned.
 */
export function resolveRelated(items, { domain, sub, selfId, write = true }) {
  const words = loadWords().filter((x) => x.domain === domain);
  const queues = loadQueues();
  const held = loadHeld().filter((x) => x.h.domain === domain);
  const taken = takenIds();
  const out = [];
  for (const raw of items ?? []) {
    const item = String(raw).trim();
    if (!item) continue;
    let id = ID_RE.test(item) ? item : null;
    const s = slugify(item);
    if (!id && s) {
      const w = words.find((x) => x.w.slug === s && x.w.status === "published" && x.sub === sub) ?? words.find((x) => x.w.slug === s && x.w.status === "published");
      id = w?.w.id
        ?? queues.filter((q) => q.domain === domain).flatMap((q) => q.entries).find((e) => slugify(e.term) === s)?.id
        ?? held.find((x) => x.h.slug === s)?.h.id ?? null;
      if (!id) { // brand-new related term: reserve an id in this subtopic's queue
        const term = /^[a-z0-9-]+$/.test(item) ? item.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) : item;
        id = newId(taken);
        const q = queues.find((x) => x.domain === domain && x.sub === sub) ?? (queues.push({ file: path.join(P.queue, `${domain}__${sub}.json`), domain, sub, entries: [] }), queues.at(-1));
        q.entries.push({ id, term, both: false });
        if (write) writeJson(q.file, q.entries);
      }
    }
    if (id && id !== selfId && !out.includes(id)) out.push(id);
  }
  return out.slice(0, 5);
}
