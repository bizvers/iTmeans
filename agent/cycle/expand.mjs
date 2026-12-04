// Full (26-column) stage: fills the DETAIL fields of already published SHORT words, in the same file (same id, slug, address).
// Writing: batches of terms, one request per batch (prompts/write-full.md). Checking: the same checks 1-5 as every full word
// (code, trusted source, copy check, two checkers from companies other than the writer, back-translation).
// The source is settled BEFORE writing (the page the short word was published with, else a new search): no writer call for a word without one.
// An entry the checks object to is revised ONCE with those objections, then checked again from the start.
// A word that fails is NOT removed or held (it is already published as a short word); it is tried again later, and skipped after 2 failures.
// Run: node --env-file=.env agent/cycle/expand.mjs --domain=web-development --subtopic=frontend [--max=40] [--batch=8] [--dry]
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { P, REPO, readJson, writeJson, ledgerAppend, resolveRelated, saveWord, wordsInTopic } from "./lib.mjs";
import { Pool, extractJson } from "./providers.mjs";
import { resolveSource, readSource, hasDetail } from "./checks.mjs";
import { detailStatus } from "./detail-status.mjs";
import { runChecks } from "./cycle.mjs";

const TRIES = path.join(REPO, "content/settings/expand-tries.json"); // {id: failures}
const WHY = path.join(REPO, "content/settings/expand-why.json"); // {id: last failure reason}, shown in the admin page
const DOUBTFUL = path.join(REPO, "content/settings/doubtful-sources.json"); // words that wait until their source is put right
const prompt = (name, vars) => {
  let t = fs.readFileSync(path.join(REPO, "agent/prompts", name), "utf8");
  for (const [k, v] of Object.entries(vars)) t = t.replaceAll(`{{${k}}}`, () => v); // a function: "$" in a model's own text stays as it is
  return t;
};
const isLimits = (e) => String(e.message).startsWith("no model available");

/** Words of one subtopic that can be expanded now (ready, or stuck after only one try), A to Z. See detail-status.mjs. */
export function shortWords(domain, sub, tries = {}) {
  const doubtful = readJson(DOUBTFUL, {});
  return wordsInTopic(domain, sub)
    .filter(({ w }) => w.status === "published" && !hasDetail(w) && (tries[w.id] ?? 0) < 2 && detailStatus(w, { tries, doubtful }).status !== "short")
    .sort((a, b) => a.w.term.localeCompare(b.w.term));
}

function merge(short, e) {
  return { ...short, level: e.level, term_hi: e.term_hi ?? null, literal_meaning: e.literal_meaning,
    field_meaning: { hi: short.field_meaning.hi, en: e.field_meaning_en }, effect: e.effect, effect_flow: e.effect_flow,
    usage: e.usage, example: e.example, caution: e.caution, related: e.related };
}

const termLine = (w) => `- "${w.term}" (Hindi pronunciation: ${w.pronunciation_hi}; Hindi meaning: ${w.field_meaning.hi})`;
const busy = (reason) => /HTTP (429|5\d\d)/.test(reason); // the source site is busy: not the word's fault

/** One writer request for these short words; returns the entries by lower-case term and who wrote them. */
async function writeEntries(pool, domain, sub, words, objections, exclude) {
  const r = await pool.ask("writer", prompt("write-full.md", { domain: domain.en, subtopic: sub.en, terms: words.map(termLine).join("\n"), objections }), exclude);
  exclude.push(r.row.company);
  return { entries: new Map((extractJson(r.text).entries ?? []).map((e) => [String(e.term).toLowerCase(), e])), row: r.row };
}

export async function expand({ domainId, subId, max = 40, batch = 8, dry = false, pool, resolve = resolveSource, reread = readSource }) {
  const taxonomy = readJson(P.taxonomy), settings = readJson(P.settings);
  const domain = taxonomy.domains.find((d) => d.id === domainId), sub = domain?.subtopics.find((s) => s.id === subId);
  if (!sub) throw new Error(`unknown domain/subtopic ${domainId}/${subId}`);
  const tries = readJson(TRIES, {});
  const todo = shortWords(domainId, subId, tries).slice(0, max);
  const sources = new Map(); // id -> source page settled for this run
  const ctx = { taxonomy, isNew: false, passScore: settings.checker_pass_score ?? 85, backPassScore: settings.backtranslation_pass_score ?? 70 };
  const results = [];
  const why = readJson(WHY, {});
  const fail = (w, reason, counts = true) => {
    if (counts) { tries[w.id] = (tries[w.id] ?? 0) + 1; why[w.id] = String(reason).slice(0, 200); if (!dry) writeJson(WHY, why); }
    results.push({ term: w.term, status: "failed", reason });
    if (!dry) ledgerAppend({ kind: "expand", outcome: "failed", domain: domainId, subtopic: subId, term: w.term, reason });
  };
  for (let i = 0; i < todo.length; i += batch) {
    const group = [];
    for (const x of todo.slice(i, i + batch)) {
      const { w } = x;
      let s = w.source_url ? await reread(w.source_url, w.term) : { ok: false };
      if (!s.ok) s = await resolve(w.term, domainId, fetch, [sub.en, domain.en]);
      if (s.ok) { sources.set(w.id, s); group.push(x); } else fail(w, s.reason, !busy(s.reason));
    }
    if (!group.length) continue;
    let entries, writerRow, lastErr = null, stopped = false;
    const triedCompanies = [];
    for (let attempt = 0; attempt < 3 && !entries; attempt++) { // a broken or cut-off reply: the next company writes the batch
      try { ({ entries, row: writerRow } = await writeEntries(pool, domain, sub, group.map((x) => x.w), "", triedCompanies)); }
      catch (e) {
        lastErr = e;
        if (isLimits(e)) { stopped = true; break; }
        if (!dry) ledgerAppend({ kind: "expand", outcome: "bad-reply", reason: e.message.slice(0, 100) });
      }
    }
    if (!entries) { // writer trouble is not the words' fault: no failure is counted against them
      results.push({ term: `(batch of ${group.length}: ${group[0].w.term}…)`, status: stopped ? "stopped" : "failed", reason: `writer: ${lastErr?.message}` });
      if (stopped) break;
      continue;
    }
    for (const { w } of group) {
      const e = entries.get(w.term.toLowerCase());
      if (!e) { fail(w, "writer gave no entry for this term"); continue; }
      const item = { domain, sub, term: w.term, id: w.id };
      const wordCtx = { ...ctx, resolveSource: async () => sources.get(w.id) };
      let res, revised = false;
      try {
        res = await runChecks(pool, item, wordCtx, merge(w, e), writerRow);
        if (!res.ok) { // one revision with the objections; any company may revise, runChecks keeps the checkers apart from it
          const note = `A checker objected to your previous version of this entry. Fix these: ${res.reasons.join("; ")}\nYour previous version: ${JSON.stringify(e)}`;
          const again = await writeEntries(pool, domain, sub, [w], note, []).catch((err) => { if (isLimits(err)) throw err; return null; });
          const fixed = again?.entries.get(w.term.toLowerCase());
          if (fixed) { revised = true; res = await runChecks(pool, item, wordCtx, merge(w, fixed), again.row); }
        }
      } catch (err) { if (isLimits(err)) { results.push({ term: w.term, status: "stopped", reason: err.message }); i = todo.length; break; } res = { ok: false, reasons: [err.message] }; }
      if (!res.ok) { fail(w, res.reasons[0]); continue; }
      res.word.created_at = w.created_at ?? res.word.created_at; // the word is not new; only its detail is
      res.word.related = resolveRelated(res.word.related, { domain: domainId, sub: subId, selfId: w.id, write: !dry });
      if (!dry) { saveWord(res.word); ledgerAppend({ kind: "expand", outcome: "expanded", domain: domainId, subtopic: subId, term: w.term, revised }); }
      results.push({ term: w.term, status: "expanded", ...(revised ? { revised } : {}) });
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
