// Where published words live on disk.
//   PACKED (the normal, since the JSONL step):  content/words/<domain>/<subtopic>/<LETTER>.jsonl
//        one JSON word per line, sorted by slug, LF line ends, no pretty-printing: one file per topic-letter.
//   LOOSE (the old way, still read):            content/words/<domain>/<subtopic>/<slug>.json
//        any loose file is read too, so a mixed folder works; packAll() turns every loose file into the pack.
// Writing a word always goes to its pack and removes a loose file of the same slug. Same id, slug and address as before.
import fs from "node:fs";
import path from "node:path";

const strip = (s) => s.replace(/^﻿/, "");
export const letterOf = (term) => { const c = String(term ?? "").trim()[0]?.toUpperCase(); return c && /[A-Z]/.test(c) ? c : "_"; };
export const packFile = (root, domain, sub, letter) => path.join(root, domain, sub, `${letter}.jsonl`);

export function readPack(file) {
  if (!fs.existsSync(file)) return [];
  return strip(fs.readFileSync(file, "utf8")).split("\n").filter((l) => l.trim()).map((l, i) => {
    try { return JSON.parse(l); } catch (e) { throw new Error(`${file} line ${i + 1}: ${e.message}`); }
  });
}
export function writePack(file, words) {
  slugCache.delete(file);
  if (!words.length) { if (fs.existsSync(file)) fs.rmSync(file); return; }
  const sorted = [...words].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, sorted.map((w) => JSON.stringify(w)).join("\n") + "\n", "utf8");
}

const subdirs = (p) => (fs.existsSync(p) ? fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : []);

/** Every word of one topic: [{file, domain, sub, w, packed}] (pack lines and loose files). */
export function wordsIn(root, domain, sub) {
  const dir = path.join(root, domain, sub), out = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, f);
    if (f.endsWith(".jsonl")) for (const w of readPack(file)) out.push({ file, domain, sub, w, packed: true });
    else if (f.endsWith(".json")) out.push({ file, domain, sub, w: JSON.parse(strip(fs.readFileSync(file, "utf8"))), packed: false });
  }
  return out;
}

/** Every word in every domain/topic folder. */
export function allWords(root) {
  const out = [];
  for (const d of subdirs(root)) for (const s of subdirs(path.join(root, d))) out.push(...wordsIn(root, d, s));
  return out;
}

// The slugs of a pack file, remembered until the file changes (size + modified time), so "does this word exist?" asked
// thousands of times in one run does not parse the same pack again and again. putWord / removeWord forget the file they write.
const slugCache = new Map();
function packSlugs(file) {
  const st = fs.statSync(file), sig = `${st.size}:${st.mtimeMs}`, hit = slugCache.get(file);
  if (hit?.sig === sig) return hit.slugs;
  const slugs = readPack(file).map((w) => w.slug);
  slugCache.set(file, { sig, slugs });
  return slugs;
}

/** Slugs of one topic (cheap check: loose files by name, packs from the remembered slug lists). */
export function slugsIn(root, domain, sub) {
  const dir = path.join(root, domain, sub), out = new Set();
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith(".jsonl")) for (const s of packSlugs(path.join(dir, f))) out.add(s);
    else if (f.endsWith(".json")) out.add(f.slice(0, -5));
  }
  return out;
}
/** Does this slug exist in the topic? Looks only at the loose file and at the pack of its first letter (not the whole topic). */
export function hasSlug(root, domain, sub, slug) {
  if (!slug) return false;
  if (fs.existsSync(path.join(root, domain, sub, `${slug}.json`))) return true;
  for (const letter of new Set([slug[0].toUpperCase(), "_"])) {
    const file = packFile(root, domain, sub, letter);
    if (fs.existsSync(file) && packSlugs(file).includes(slug)) return true;
  }
  return false;
}
export function countIn(root, domain, sub) { return slugsIn(root, domain, sub).size; }

/** Saves one word into its pack (replacing the line with the same id or slug); removes a loose file of the same slug. */
export function putWord(root, w) {
  const file = packFile(root, w.domain, w.subtopic, w.letter ?? letterOf(w.term));
  const rest = readPack(file).filter((x) => x.id !== w.id && x.slug !== w.slug);
  writePack(file, [...rest, w]);
  const loose = path.join(root, w.domain, w.subtopic, `${w.slug}.json`);
  if (fs.existsSync(loose)) fs.rmSync(loose);
  return file;
}

/** Removes a word (pack line or loose file). Returns true if something was removed. */
export function removeWord(root, domain, sub, slug) {
  const loose = path.join(root, domain, sub, `${slug}.json`);
  let gone = false;
  if (fs.existsSync(loose)) { fs.rmSync(loose); gone = true; }
  const dir = path.join(root, domain, sub);
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".jsonl"))) {
    const file = path.join(dir, f), words = readPack(file), keep = words.filter((x) => x.slug !== slug);
    if (keep.length !== words.length) { writePack(file, keep); gone = true; }
  }
  return gone;
}

/** Turns every loose word file into pack lines. Verifies the result by reading it back; only then deletes the loose files.
 *  Returns {words, packs, loose, bad:[...]}. With dry=true nothing is written. */
export function packAll(root, { dry = false } = {}) {
  const loose = allWords(root).filter((x) => !x.packed);
  const bad = [], groups = new Map();
  for (const x of loose) {
    const w = x.w;
    if (!w.slug || !w.id || w.domain !== x.domain || w.subtopic !== x.sub || path.basename(x.file, ".json") !== w.slug) { bad.push(`${x.file}: id/slug/folder do not match the file`); continue; }
    const letter = w.letter ?? letterOf(w.term), key = packFile(root, x.domain, x.sub, letter);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(x);
  }
  if (bad.length) return { words: loose.length, packs: 0, loose: loose.length, bad };
  const before = new Map(allWords(root).map((x) => [x.w.id, JSON.stringify(x.w)]));
  if (dry) return { words: loose.length, packs: groups.size, loose: loose.length, bad };
  for (const [file, xs] of groups) {
    const have = readPack(file), ids = new Set(xs.map((x) => x.w.id));
    writePack(file, [...have.filter((w) => !ids.has(w.id) && !xs.some((x) => x.w.slug === w.slug)), ...xs.map((x) => x.w)]);
  }
  for (const x of loose) { // read back before deleting anything
    const back = readPack(packFile(root, x.domain, x.sub, x.w.letter ?? letterOf(x.w.term))).find((w) => w.id === x.w.id);
    if (!back || JSON.stringify(back) !== JSON.stringify(x.w)) { bad.push(`${x.w.slug}: pack line differs from the loose file; nothing deleted`); }
  }
  if (bad.length) return { words: loose.length, packs: groups.size, loose: loose.length, bad };
  for (const x of loose) fs.rmSync(x.file);
  const after = new Map(allWords(root).map((x) => [x.w.id, JSON.stringify(x.w)]));
  if (after.size !== before.size || [...before].some(([id, j]) => after.get(id) !== j)) bad.push("after packing the set of words is not identical to before");
  return { words: loose.length, packs: groups.size, loose: 0, bad };
}
