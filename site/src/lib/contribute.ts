// Build-time data for the "contribute" page (user's decision, 10 Dec 2026): which short words are ready for detail, and how many
// words each contributor already got published. Contributors are known only by a short hash of their account id ("contrib-<hash>"),
// never by name, so nothing here points to a person.
import fs from "node:fs";
import path from "node:path";
import { wordsIn } from "../../../agent/cycle/words-store.mjs";
import { detailStatus } from "../../../agent/cycle/detail-status.mjs";

const CONTENT = path.resolve(process.cwd(), "..", "content");
const read = (f: string) => { try { return JSON.parse(fs.readFileSync(path.join(CONTENT, f), "utf8").replace(/^﻿/, "")); } catch { return {}; } };
const PER_TOPIC = 25, TOTAL = 1600; // a page takes 5 at random; enough between two site builds, and the file stays small for phones

export function contributeData() {
  const tax = read("taxonomy/taxonomy.json");
  const ctx = { tries: read("settings/expand-tries.json"), why: read("settings/expand-why.json"), doubtful: read("settings/doubtful-sources.json") };
  const topics: Record<string, [string, string]> = {};
  const words: [string, string, string, string, string][] = []; // [id, term, "domain/sub", pronunciation, Hindi meaning]
  const stats: Record<string, number> = {};
  for (const d of (tax.domains ?? []).filter((x: any) => x.active !== false)) {
    for (const s of d.subtopics ?? []) {
      const key = `${d.id}/${s.id}`;
      let n = 0;
      for (const { w } of wordsIn(path.join(CONTENT, "words"), d.id, s.id) as { w: any }[]) {
        const by = String(w.written_by ?? "");
        if (by.startsWith("contrib-") && w.literal_meaning) { const h = by.split("/")[0].slice(8); stats[h] = (stats[h] ?? 0) + 1; }
        if (n >= PER_TOPIC || words.length >= TOTAL || w.status !== "published") continue;
        if (detailStatus(w, ctx).status !== "ready") continue;
        words.push([w.id, w.term, key, w.pronunciation_hi ?? "", w.field_meaning?.hi ?? ""]);
        n++;
      }
      if (n) topics[key] = [d.en ?? d.id, s.en ?? s.id];
    }
  }
  return { topics, words, stats };
}
