// Detail written OUTSIDE the free models (user's decision, 8 Dec 2026: a trial where Claude writes the detail in a chat session
// and the free models only check it). The writer is recorded as "anthropic/<model>"; Anthropic is not in config/models.json,
// so both checkers always come from two OTHER companies, and from each other: the rule "two checkers of different companies,
// writer from a third" holds as for every full word. The checks are exactly those of expand.mjs (checkGroup).
//
// Input: content/prewritten/<domain>__<subtopic>.json = {"writer": "anthropic/<model>", "entries": [ {id, term, ...write-full.md fields} ]}
// A word that passes is saved (same file, id, address) and leaves the input; one that fails stays there with its objections
// ("_objections"), for the writer to revise. Failures here are NOT counted in expand-tries.json: the free cycle may still try the word.
// Run: node agent/cycle/prewritten.mjs [--group=5] [--dry]
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { P, REPO, readJson, writeJson, ledgerAppend, resolveRelated, saveWord, wordsInTopic } from "./lib.mjs";
import { Pool } from "./providers.mjs";
import { resolveSource, readSource, hasDetail } from "./checks.mjs";
import { checkGroup } from "./expand.mjs";

export const DIR = path.join(REPO, "content/prewritten");
const isLimits = (e) => String(e.message).startsWith("no model available");

/**
 * "anthropic/claude-opus-5-5" or "contrib-<hash>/google-ai-studio/gemini-3.5-flash" -> the row checkGroup uses.
 * written_by becomes the whole label; the COMPANY (never a checker) comes from config/models.json by service and model.
 */
export function writerRow(label = "anthropic/claude") {
  const parts = String(label).split("/");
  const real = parts[0].startsWith("contrib-") ? parts.slice(1) : parts;
  const [service, ...rest] = real, model = rest.join("/");
  const rows = readJson(P.models, { models: [] }).models ?? [];
  const company = service === "anthropic" ? "Anthropic"
    : rows.find((r) => r.service === service && r.model === model)?.company ?? rows.find((r) => r.service === service)?.company ?? `unknown:${service}`;
  const i = String(label).lastIndexOf("/");
  return { service: String(label).slice(0, i), model: String(label).slice(i + 1), company, label: String(label) };
}

/** Checks and publishes the entries of one input file. Returns [{term, status, reasons?}]. */
export async function checkFile(file, { pool, group = 5, dry = false, resolve = resolveSource, reread = readSource }) {
  const [domainId, subId] = path.basename(file, ".json").split("__"); // <domain>__<subtopic>[__<tag>].json
  const taxonomy = readJson(P.taxonomy), settings = readJson(P.settings);
  const domain = taxonomy.domains.find((d) => d.id === domainId), sub = domain?.subtopics.find((s) => s.id === subId);
  if (!sub) throw new Error(`unknown domain/subtopic ${domainId}/${subId}`);
  const input = readJson(file);
  const keepFailed = input.keepFailed !== false; // contributions: a failed entry is dropped (nobody revises it); Claude's stay for revision
  const ctx = { taxonomy, domain, sub, dry, sources: new Map(), passScore: settings.checker_pass_score ?? 85, backPassScore: settings.backtranslation_pass_score ?? 70 };
  const byId = new Map(wordsInTopic(domainId, subId).map((x) => [x.w.id, x]));
  const results = [], keep = [];
  const log = (e, writer) => { if (!dry) ledgerAppend({ kind: "expand", domain: domainId, subtopic: subId, writer, ...e }); };

  const todo = [], seen = new Set();
  for (const e of input.entries ?? []) {
    const x = byId.get(e.id);
    if (!x || x.w.term !== e.term) { results.push({ term: e.term, status: "failed", reasons: ["no short word with this id and term in the topic"] }); continue; }
    if (hasDetail(x.w) || seen.has(e.id)) { results.push({ term: e.term, status: "skipped", reasons: ["already has detail"] }); continue; }
    seen.add(e.id);
    todo.push({ x, e, row: writerRow(e._writer ?? input.writer) });
  }
  try {
    for (let i = 0; i < todo.length; i += group) {
      const ready = [];
      for (const it of todo.slice(i, i + group)) {
        let s = it.x.w.source_url ? await reread(it.x.w.source_url, it.x.w.term) : { ok: false };
        if (!s.ok) s = await resolve(it.x.w.term, domainId, fetch, [sub.en, domain.en]);
        if (s.ok) { ctx.sources.set(it.x.w.id, s); ready.push(it); }
        else { if (keepFailed) keep.push({ ...it.e, _objections: [`source: ${s.reason}`] }); results.push({ term: it.e.term, status: "failed", reasons: [`source: ${s.reason}`] }); log({ outcome: "failed", term: it.e.term, reason: `source: ${s.reason}` }, it.row.label); }
      }
      if (!ready.length) continue;
      const checked = await checkGroup(pool, ready, ctx);
      checked.forEach((r, k) => {
        const { x, e, row } = ready[k];
        if (r.ok) {
          r.word.created_at = x.w.created_at ?? r.word.created_at;
          r.word.related = resolveRelated(r.word.related, { domain: domainId, sub: subId, selfId: x.w.id, write: !dry });
          if (!dry) saveWord(r.word);
          log({ outcome: "expanded", term: e.term }, row.label);
          results.push({ term: e.term, status: "expanded" });
        } else {
          const { _objections, ...clean } = e;
          if (keepFailed || r.waiting) keep.push({ ...clean, _objections: r.reasons });
          log({ outcome: r.waiting ? "waiting" : "failed", term: e.term, reason: r.reasons[0] }, row.label);
          results.push({ term: e.term, status: r.waiting ? "waiting" : "failed", reasons: r.reasons });
        }
      });
    }
  } catch (err) {
    if (!isLimits(err)) throw err;
    const done = new Set(results.map((r) => r.term));
    for (const it of todo) if (!done.has(it.e.term)) { keep.push(it.e); results.push({ term: it.e.term, status: "waiting", reasons: [err.message] }); }
  }
  if (!dry) { if (keep.length) writeJson(file, { ...input, entries: keep }); else fs.rmSync(file); }
  return results;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
  if (readJson(P.settings).stop_all) { console.log("prewritten: stop all is on; nothing done"); process.exit(0); }
  if (readJson(P.pause, { paused: false }).paused) { console.log("prewritten: the cycle is paused; nothing done"); process.exit(0); }
  const files = fs.existsSync(DIR) ? fs.readdirSync(DIR).filter((f) => f.endsWith(".json")).map((f) => path.join(DIR, f)) : [];
  const pool = new Pool(readJson(P.models).models, { balance: true });
  const t0 = Date.now(), usedBefore = Object.values(pool.used).reduce((a, b) => a + b, 0);
  const all = [];
  for (const f of files) all.push(...await checkFile(f, { pool, group: Number(arg("group", 5)), dry: process.argv.includes("--dry") }));
  for (const r of all) console.log(`${r.status.padEnd(9)} ${r.term}${r.reasons ? "  <- " + r.reasons.join("; ").slice(0, 300) : ""}`);
  const n = (s) => all.filter((r) => r.status === s).length;
  console.log(JSON.stringify({ expanded: n("expanded"), failed: n("failed"), waiting: n("waiting"), skipped: n("skipped"), ai_requests: Object.values(pool.used).reduce((a, b) => a + b, 0) - usedBefore, minutes: Math.round((Date.now() - t0) / 60000) }));
}
