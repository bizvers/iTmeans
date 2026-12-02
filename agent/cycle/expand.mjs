// Full (26-column) stage: fills the DETAIL fields of already published SHORT words, in the same file (same id, slug, address).
// Writing: batches of terms, one request per batch (prompts/write-full.md). Checking: the same checks 1-5 as every full word
// (code, trusted source, copy check, two checkers from companies other than the writer, back-translation).
// A word that fails is NOT removed or held (it is already published as a short word); it is tried again later, and skipped after 2 failures.
// Run: node --env-file=.env agent/cycle/expand.mjs --domain=web-development --subtopic=frontend [--max=40] [--batch=8] [--dry]
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { P, REPO, readJson, writeJson, ledgerAppend, resolveRelated, saveWord, wordsInTopic } from "./lib.mjs";
import { Pool, extractJson } from "./providers.mjs";
import { resolveSource, hasDetail } from "./checks.mjs";
import { runChecks } from "./cycle.mjs";

const TRIES = path.join(REPO, "content/settings/expand-tries.json"); // {id: failures}
const prompt = (name, vars) => {
  let t = fs.readFileSync(path.join(REPO, "agent/prompts", name), "utf8");
  for (const [k, v] of Object.entries(vars)) t = t.replaceAll(`{{${k}}}`, v);
  return t;
};
const isLimits = (e) => String(e.message).startsWith("no model available");

/** Published short words of one subtopic that still need their detail fields, A to Z. */
export function shortWords(domain, sub, tries = {}) {
  return wordsInTopic(domain, sub)
    .filter(({ w }) => w.status === "published" && !hasDetail(w) && (tries[w.id] ?? 0) < 2)
    .sort((a, b) => a.w.term.localeCompare(b.w.term));
}

function merge(short, e) {
  return { ...short, level: e.level, term_hi: e.term_hi ?? null, literal_meaning: e.literal_meaning,
    field_meaning: { hi: short.field_meaning.hi, en: e.field_meaning_en }, effect: e.effect, effect_flow: e.effect_flow,
    usage: e.usage, example: e.example, caution: e.caution, related: e.related };
}

export async function expand({ domainId, subId, max = 40, batch = 8, dry = false, pool, resolve = resolveSource }) {
  const taxonomy = readJson(P.taxonomy), settings = readJson(P.settings);
  const domain = taxonomy.domains.find((d) => d.id === domainId), sub = domain?.subtopics.find((s) => s.id === subId);
  if (!sub) throw new Error(`unknown domain/subtopic ${domainId}/${subId}`);
  const tries = readJson(TRIES, {});
  const todo = shortWords(domainId, subId, tries).slice(0, max);
  const ctx = { taxonomy, isNew: false, passScore: settings.checker_pass_score ?? 85, backPassScore: settings.backtranslation_pass_score ?? 70, resolveSource: (t, d) => resolve(t, d) };
  const results = [];
  for (let i = 0; i < todo.length; i += batch) {
    const group = todo.slice(i, i + batch);
    let entries, writerRow, lastErr = null, stopped = false;
    const triedCompanies = [];
    const terms = group.map(({ w }) => `- "${w.term}" (Hindi pronunciation: ${w.pronunciation_hi}; Hindi meaning: ${w.field_meaning.hi})`).join("\n");
    for (let attempt = 0; attempt < 3 && !entries; attempt++) { // a broken or cut-off reply: the next company writes the batch
      try {
        const r = await pool.ask("writer", prompt("write-full.md", { domain: domain.en, subtopic: sub.en, terms }), triedCompanies);
        triedCompanies.push(r.row.company);
        try { entries = new Map((extractJson(r.text).entries ?? []).map((e) => [String(e.term).toLowerCase(), e])); writerRow = r.row; }
        catch (e) { lastErr = e; if (!dry) ledgerAppend({ kind: "expand", outcome: "bad-reply", model: `${r.row.service}/${r.row.model}`, reason: e.message.slice(0, 100) }); }
      } catch (e) { lastErr = e; if (isLimits(e)) { stopped = true; break; } }
    }
    if (!entries) { // writer trouble is not the words' fault: no failure is counted against them
      results.push({ term: `(batch of ${group.length}: ${group[0].w.term}…)`, status: stopped ? "stopped" : "failed", reason: `writer: ${lastErr?.message}` });
      if (stopped) break;
      continue;
    }
    for (const { file, w } of group) {
      const e = entries.get(w.term.toLowerCase());
      if (!e) { tries[w.id] = (tries[w.id] ?? 0) + 1; results.push({ term: w.term, status: "failed", reason: "writer gave no entry for this term" }); continue; }
      const item = { domain, sub, term: w.term, id: w.id };
      let res;
      try { res = await runChecks(pool, item, ctx, merge(w, e), writerRow); }
      catch (err) { if (isLimits(err)) { results.push({ term: w.term, status: "stopped", reason: err.message }); i = todo.length; break; } res = { ok: false, reasons: [err.message] }; }
      if (!res.ok) { tries[w.id] = (tries[w.id] ?? 0) + 1; results.push({ term: w.term, status: "failed", reason: res.reasons[0] }); if (!dry) ledgerAppend({ kind: "expand", outcome: "failed", domain: domainId, subtopic: subId, term: w.term, reason: res.reasons[0] }); continue; }
      res.word.created_at = w.created_at ?? res.word.created_at; // the word is not new; only its detail is
      res.word.related = resolveRelated(res.word.related, { domain: domainId, sub: subId, selfId: w.id, write: !dry });
      if (!dry) { saveWord(res.word); ledgerAppend({ kind: "expand", outcome: "expanded", domain: domainId, subtopic: subId, term: w.term }); }
      results.push({ term: w.term, status: "expanded" });
    }
    if (!dry) writeJson(TRIES, tries);
  }
  if (!dry) writeJson(TRIES, tries);
  return { results, left: shortWords(domainId, subId, tries).length };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
  if (readJson(P.settings).stop_all) { console.log("expand: stop all is on; nothing done"); process.exit(0); }
  const out = await expand({ domainId: arg("domain"), subId: arg("subtopic"), max: Number(arg("max", 40)), batch: Number(arg("batch", 8)), dry: process.argv.includes("--dry"), pool: new Pool(readJson(P.models).models, { balance: true }) });
  for (const r of out.results) console.log(`${r.status.padEnd(9)} ${r.term}${r.reason ? "  <- " + r.reason.slice(0, 200) : ""}`);
  const n = (s) => out.results.filter((r) => r.status === s).length;
  console.log(JSON.stringify({ expanded: n("expanded"), failed: n("failed"), stopped: n("stopped"), short_left: out.left }));
}
