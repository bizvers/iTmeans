// Packs the loose word files (content/words/<domain>/<subtopic>/<slug>.json) into one JSONL file per topic-letter
// (content/words/<domain>/<subtopic>/<LETTER>.jsonl, one word per line, sorted by slug).
//   node scripts/pack-words.mjs --dry    only say what would be packed (nothing written)
//   node scripts/pack-words.mjs          pack, read every pack back, compare with the loose files, and only then delete them
// Safe to run again at any time: with nothing loose it does nothing, and words saved loose meanwhile are added to their pack.
import path from "node:path";
import { P } from "../agent/cycle/lib.mjs";
import { packAll, allWords } from "../agent/cycle/words-store.mjs";

const dry = process.argv.includes("--dry");
const before = allWords(P.words);
const r = packAll(P.words, { dry });
const after = dry ? before : allWords(P.words);
console.log(`${dry ? "would pack" : "packed"}: ${r.words} loose words into ${r.packs} pack files`);
console.log(`words before: ${before.length}, after: ${after.length}, still loose: ${after.filter((x) => !x.packed).length}`);
if (r.bad.length) {
  console.error(`\nSTOPPED, nothing was deleted: ${r.bad.length} problem(s)`);
  for (const b of r.bad.slice(0, 20)) console.error("  " + path.relative(P.words, b));
  process.exit(1);
}
if (!dry && after.length !== before.length) { console.error("word count changed: this must not happen"); process.exit(1); }
