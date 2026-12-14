// Full (26-column) stage: fills the DETAIL fields of already published SHORT words, in the same file (same id, slug, address).
// Words go in groups of `group` (default 5):
//   1. the source is settled BEFORE writing (the page the short word was published with, else a new search): no writer call without one
//   2. writing: small requests of `batch` terms (default 2), because long replies came back cut off (4 Dec 2026: 5 of 15 words lost)
//   3. checking the whole group together (checkGroup): code check and copy check per word; then ONE request per checker for the
//      group, two checkers from companies other than every writer in it; then back-translation of the group in two requests
//   4. entries the checks object to are revised ONCE (one request each, with the objections) and checked again together
// The rules are the same as for every full word; only the number of requests is smaller.
// A word that fails is NOT removed or held (it is already published as a short word); it is tried again later, and skipped after 2 failures.
// Run: node --env-file=.env agent/cycle/expand.mjs --domain=web-development --subtopic=frontend [--max=40] [--batch=2] [--group=5] [--dry]
//  or: node agent/cycle/expand.mjs --auto --minutes=30   (hourly: topic after topic until the time or a free limit ends)
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { P, REPO, readJson, writeJson, ledgerAppend, resolveRelated, saveWord, wordsInTopic, today } from "./lib.mjs";
import { Pool, extractJson } from "./providers.mjs";
import { resolveSource, readSource, hasDetail, codeCheck, detailQualityCheck, copyCheck } from "./checks.mjs";
import { detailStatus } from "./detail-status.mjs";

const TRIES = path.join(REPO, "content/settings/expand-tries.json"); // {id: failures}
const WHY = path.join(REPO, "content/settings/expand-why.json"); // {id: last failure reason}, shown in the admin page
const DOUBTFUL = path.join(REPO, "content/settings/doubtful-sources.json"); // words that wait until their source is put right
// 12 Dec 2026: entries that were written but found no free checker are KEPT here and checked first in a later run, instead of
// being written again (about 190 a day were thrown away, each costing writer requests). {id: {e, row, at}}; kept 7 days at most.
const PENDING = path.join(REPO, "content/settings/expand-pending.json");
const PENDING_DAYS = 7;
const Q = ["belongs_to_subtopic", "literal_ok", "field_ok", "effect_usage_ok", "hi_en_same", "level_ok"];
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

export function merge(short, e) {
  return { ...short, level: e.level, term_hi: e.term_hi ?? null, literal_meaning: e.literal_meaning,
    field_meaning: { hi: short.field_meaning.hi, en: e.field_meaning_en }, effect: e.effect, effect_flow: e.effect_flow,
    usage: e.usage, example: e.example, caution: e.caution, related: e.related };
}

const termLine = (w) => `- "${w.term}" (Hindi pronunciation: ${w.pronunciation_hi}; Hindi meaning: ${w.field_meaning.hi})`;
const busy = (reason) => /HTTP (429|5\d\d)/.test(reason); // the source site is busy: not the word's fault
const lower = (t) => String(t).toLowerCase();

/** One writer request for these short words; returns the entries by lower-case term and who wrote them. */
async function writeEntries(pool, domain, sub, words, objections, exclude) {
  const r = await pool.ask("writer", prompt("write-full.md", { domain: domain.en, subtopic: sub.en, terms: words.map(termLine).join("\n"), objections }), exclude);
  exclude.push(r.row.company);
  return { entries: new Map((extractJson(r.text).entries ?? []).map((e) => [lower(e.term), e])), row: r.row };
}

/**
 * Writes words in requests of `batch`. The whole group is written by ONE company where possible, so enough other companies are
 * left to check it (4 Dec 2026: retries spread one group over four companies and no checker was left). A company whose reply
 * is broken, or whose models are used up, is dropped for the group and the next one writes. Returns [{x, e, row}] and the words left unwritten.
 */
async function writeAll(pool, domain, sub, list, batch, note) {
  const out = [], lost = [], dropped = [];
  const companies = [...new Set((pool.rows ?? []).map((r) => r.company))];
  let chosen = null;
  for (let i = 0; i < list.length; i += batch) {
    const part = list.slice(i, i + batch);
    let got = null, err = null;
    for (let attempt = 0; attempt < 4 && !got; attempt++) {
      const only = chosen && companies.length ? companies.filter((c) => c !== chosen) : [...dropped];
      const asked = [...only];
      try { got = await writeEntries(pool, domain, sub, part.map((x) => x.w), note(part), asked); chosen ??= got.row.company; }
      catch (e) {
        err = e;
        if (isLimits(e) && !chosen) throw e; // no writer at all: the free limits are used up
        const who = isLimits(e) ? chosen : asked[only.length]; // the company that answered badly, or whose models are used up
        if (who) dropped.push(who);
        if (who === chosen) chosen = null;
        if (!isLimits(e)) note.bad?.(e);
      }
    }
    for (const x of part) {
      const e = got?.entries.get(lower(x.w.term));
      if (e) out.push({ x, e, row: got.row }); else lost.push({ x, reason: got ? "writer gave no entry for this term" : `writer: ${err?.message}`, writerTrouble: !got });
    }
  }
  return { out, lost };
}

/**
 * Checks 1-5 for a group of written entries with as few requests as possible. Returns [{ok, reasons, word}] in the same order.
 * The two checkers come from companies other than ALL the writers of the group (and the second other than the first).
 */
export async function checkGroup(pool, items, ctx) {
  // every checker's verdicts are counted and written to the ledger as {kind:"verdict"} (15 Dec 2026: the admin's daily table of
  // what each named checker passed and refused); one line per checker per group, not per word
  const tally = new Map();
  try { return await checkGroupInner(pool, items, ctx, (row, step, passed) => {
    const k = `${row.service}/${row.model}/${step}`;
    const t = tally.get(k) ?? tally.set(k, { service: row.service, model: row.model, step, passed: 0, refused: 0 }).get(k);
    t[passed ? "passed" : "refused"]++;
  }); }
  finally { if (!ctx.dry) for (const t of tally.values()) ledgerAppend({ kind: "verdict", ...t }); }
}

async function checkGroupInner(pool, items, ctx, count) {
  const res = items.map(({ x, e, row }) => {
    const word = merge(x.w, e), s = ctx.sources.get(x.w.id);
    const bad = [...codeCheck(word, { domain: ctx.domain.id, subtopic: ctx.sub.id, taxonomy: ctx.taxonomy, isNew: false }), ...detailQualityCheck(word), ...copyCheck(word, s.text)];
    return { ok: !bad.length, reasons: bad, word, row, url: s.url };
  });
  const live = () => res.filter((r) => r.ok);
  if (!live().length) return res;

  // AI checks: one request per checker for the whole group
  // no checker left (used up, or every company already wrote): the group WAITS for a later run; no failure is counted
  const wait = (e) => { if (!isLimits(e)) throw e; for (const r of live()) { r.ok = false; r.waiting = true; r.reasons.push("no checker available now"); } return res; };
  const writers = [...new Set(live().map((r) => r.row.company))];
  const text = (items) => prompt("check-many.md", { domain: ctx.domain.en, subtopic: ctx.sub.en,
    entries: JSON.stringify(items.map((r) => { const { id, domain, subtopic, letter, slug, status, written_by, checked_by, created_at, source_url, kind, ...rest } = r.word; return rest; })) });
  // the verdict of checker c for word r: by term, or by position if it rewrote the term ("Fetch API" -> "fetch") but answered every entry in order
  const reader = (c, sent) => {
    let list = [];
    try { list = extractJson(c.text).results ?? []; } catch { /* unreadable: no verdicts */ }
    const byTerm = new Map(list.map((v) => [lower(v.term), v]));
    const byOrder = list.length === sent.length ? new Map(sent.map((r, i) => [r, list[i]])) : new Map();
    return (r) => byTerm.get(lower(r.word.term)) ?? byOrder.get(r);
  };
  const judge = (r, v, c) => {
    count(c.row, "check", Q.every((q) => v[q] === true) && v.score >= ctx.passScore);
    if (!(Q.every((q) => v[q] === true) && v.score >= ctx.passScore)) { r.ok = false; r.reasons.push(...(v.objections?.length ? v.objections : [`${c.row.model}: failed a question or score ${v.score} < ${ctx.passScore}`])); }
    (r.checkers ??= []).push(`${c.row.service}/${c.row.model}`);
  };
  const sent = live();
  let c1, c2;
  try { c1 = await pool.ask("checker", text(sent), writers); c2 = await pool.ask("checker", text(sent), [...writers, c1.row.company]); }
  catch (e) { return wait(e); }
  for (const c of [c1, c2]) { const get = reader(c, sent); for (const r of sent) { const v = get(r); if (r.ok && v) judge(r, v, c); } }
  // a checker that gave no verdict for a word is replaced by a checker of yet another company (at most 2 more requests);
  // a word still without two verdicts WAITS for a later run: silence is not a failure
  const used = new Set([...writers, c1.row.company, c2.row.company]);
  for (let extra = 0; extra < 2; extra++) {
    const open = live().filter((r) => (r.checkers?.length ?? 0) < 2);
    if (!open.length) break;
    let c;
    try { c = await pool.ask("checker", text(open), [...used]); } catch (e) { if (!isLimits(e)) throw e; break; }
    used.add(c.row.company);
    const get = reader(c, open);
    for (const r of open) { const v = get(r); if (v) judge(r, v, c); }
  }
  for (const r of live()) if ((r.checkers?.length ?? 0) < 2) { r.ok = false; r.waiting = true; r.reasons.push("a checker gave no verdict; waits for a later run"); }
  if (!live().length) return res;

  // back-translation: Hindi meanings -> English in one request, then all pairs compared in one request
  const his = live();
  let t, cmp, back = [];
  try { t = await pool.ask("checker", prompt("backtranslate-many.md", { list: JSON.stringify(his.map((r) => r.word.field_meaning.hi)) }), [c1.row.company]); }
  catch (e) { return wait(e); }
  try { back = extractJson(t.text).en ?? []; } catch { /* checked as a mismatch below */ }
  const pairs = his.map((r, i) => [r.word.field_meaning.en, String(back[i] ?? "")]);
  try { cmp = await pool.ask("checker", prompt("compare-many.md", { pairs: JSON.stringify(pairs) }), [c1.row.company]); }
  catch (e) { return wait(e); }
  let verdicts = [];
  try { verdicts = extractJson(cmp.text).results ?? []; } catch { /* mismatch below */ }
  his.forEach((r, i) => { const v = verdicts[i]; count(cmp.row, "back", !!(back[i] && v?.same === true && v.score >= ctx.backPassScore)); if (!(back[i] && v?.same === true && v.score >= ctx.backPassScore)) { r.ok = false; r.reasons.push(`back-translation mismatch (score ${v?.score})`);
    // 12 Dec 2026: the Hindi meaning is fixed (published short word), so the revision gets a clear target for the English
    // (before this, about 85 a day failed here twice, because the reviser only saw a score)
    if (back[i]) r.reasons.push(`the fixed Hindi meaning, put back into English, reads: "${String(back[i]).slice(0, 300)}". Rewrite field_meaning_en to say the same thing as this, no more and no less (it may be worded better)`); } });

  for (const r of live()) Object.assign(r.word, { source_url: r.url, written_by: `${r.row.service}/${r.row.model}`, checked_by: r.checkers, checked_at: today() });
  return res;
}

export async function expand({ domainId, subId, max = 40, batch = 2, group = 5, dry = false, pool, resolve = resolveSource, reread = readSource, deadline = Infinity }) {
  const taxonomy = readJson(P.taxonomy), settings = readJson(P.settings);
  const domain = taxonomy.domains.find((d) => d.id === domainId), sub = domain?.subtopics.find((s) => s.id === subId);
  if (!sub) throw new Error(`unknown domain/subtopic ${domainId}/${subId}`);
  const tries = readJson(TRIES, {}), why = readJson(WHY, {}), pending = readJson(PENDING, {});
  const fresh = (p) => p?.e && p.row?.company && (Date.now() - Date.parse(p.at ?? 0)) / 86400000 <= PENDING_DAYS;
  const todo = shortWords(domainId, subId, tries).slice(0, max);
  const ctx = { taxonomy, domain, sub, dry, sources: new Map(), passScore: settings.checker_pass_score ?? 85, backPassScore: settings.backtranslation_pass_score ?? 70 };
  const results = [];
  const label = (row) => (row ? `${row.service}/${row.model}` : undefined); // the writer, for the admin's daily table (15 Dec 2026)
  const fail = (w, reason, counts = true, row = null) => {
    if (counts) { tries[w.id] = (tries[w.id] ?? 0) + 1; why[w.id] = String(reason).slice(0, 200); delete pending[w.id]; }
    results.push({ term: w.term, status: "failed", reason });
    if (!dry) ledgerAppend({ kind: "expand", outcome: "failed", domain: domainId, subtopic: subId, term: w.term, reason, writer: label(row) });
  };
  const save = () => { if (!dry) { writeJson(TRIES, tries); writeJson(WHY, why); writeJson(PENDING, pending); } };
  const keep = (x, e, row) => { pending[x.w.id] = { e, row: { service: row.service, model: row.model, company: row.company }, at: pending[x.w.id]?.at ?? new Date().toISOString() }; };
  const publish = (r, x, revised) => {
    delete pending[x.w.id];
    r.word.created_at = x.w.created_at ?? r.word.created_at; // the word is not new; only its detail is
    r.word.related = resolveRelated(r.word.related, { domain: domainId, sub: subId, selfId: x.w.id, write: !dry });
    if (!dry) { saveWord(r.word); ledgerAppend({ kind: "expand", outcome: "expanded", domain: domainId, subtopic: subId, term: x.w.term, revised, writer: label(r.row) }); }
    results.push({ term: x.w.term, status: "expanded", ...(revised ? { revised } : {}) });
  };
  const waiting = (w) => { results.push({ term: w.term, status: "waiting", reason: "no checker available now" }); if (!dry) ledgerAppend({ kind: "expand", outcome: "waiting", domain: domainId, subtopic: subId, term: w.term }); };
  const noteBad = (e) => { if (!dry) ledgerAppend({ kind: "expand", outcome: "bad-reply", reason: e.message.slice(0, 100) }); };

  try {
    for (let i = 0; i < todo.length; i += group) {
      if (Date.now() > deadline) { results.push({ term: "(rest)", status: "timeup" }); break; } // the run's time is up: the rest waits for the next run
      const ready = [];
      for (const x of todo.slice(i, i + group)) {
        let s = x.w.source_url ? await reread(x.w.source_url, x.w.term) : { ok: false };
        if (!s.ok) s = await resolve(x.w.term, domainId, fetch, [sub.en, domain.en]);
        if (s.ok) { ctx.sources.set(x.w.id, s); ready.push(x); } else fail(x.w, s.reason, !busy(s.reason));
      }
      if (!ready.length) continue;

      const first = Object.assign(() => "", { bad: noteBad });
      // entries already written in an earlier run (they only waited for a checker) are not written again
      const kept = ready.filter((x) => fresh(pending[x.w.id])).map((x) => ({ x, e: pending[x.w.id].e, row: pending[x.w.id].row }));
      const toWrite = ready.filter((x) => !kept.some((k) => k.x === x));
      const { out: written, lost } = toWrite.length ? await writeAll(pool, domain, sub, toWrite, batch, first) : { out: [], lost: [] };
      const out = [...kept, ...written];
      for (const l of lost) fail(l.x.w, l.reason, !l.writerTrouble); // writer trouble is not the word's fault
      if (!out.length) { save(); continue; }

      const checked = await checkGroup(pool, out, ctx);
      const again = [];
      checked.forEach((r, k) => (r.ok ? publish(r, out[k].x, false) : r.waiting ? (keep(out[k].x, out[k].e, out[k].row), waiting(out[k].x.w)) : again.push({ x: out[k].x, e: out[k].e, reasons: r.reasons })));
      save(); // what is known is kept at once: a run cut off later loses nothing of this group
      // no checker left at all: writing more groups would only spend the writers' limits on words that cannot be checked today
      if (checked.every((r) => r.waiting && r.reasons.includes("no checker available now"))) throw new Error("no model available for checker (the group waits)");

      if (again.length) { // one revision each, with that word's objections; then the revised ones are checked together
        const note = Object.assign((part) => {
          const a = again.find((y) => y.x === part[0]);
          return `A checker objected to your previous version of this entry. Fix these: ${a.reasons.join("; ")}\nYour previous version: ${JSON.stringify(a.e)}`;
        }, { bad: noteBad });
        let fixed;
        try { fixed = await writeAll(pool, domain, sub, again.map((a) => a.x), 1, note); }
        catch (e) { for (const a of again) fail(a.x.w, a.reasons[0]); save(); throw e; } // no writer left: the first objections stand
        for (const l of fixed.lost) fail(l.x.w, again.find((a) => a.x === l.x).reasons[0]);
        if (fixed.out.length) {
          const rechecked = await checkGroup(pool, fixed.out, ctx);
          rechecked.forEach((r, k) => (r.ok ? publish(r, fixed.out[k].x, true) : r.waiting ? fail(fixed.out[k].x.w, again.find((a) => a.x === fixed.out[k].x).reasons[0], true, r.row) : fail(fixed.out[k].x.w, r.reasons[0], true, r.row)));
        }
      }
      save();
    }
  } catch (e) {
    if (!isLimits(e)) throw e;
    results.push({ term: "(rest)", status: "stopped", reason: e.message }); // a free limit ran out: the rest waits for the next run
  }
  save();
  return { results, left: shortWords(domainId, subId, tries).length };
}

/**
 * Hourly use (user's decision, 6 Dec 2026: after the new words, ALL the rest of the free limits goes to the detail):
 * one topic at a time, in the site's order of subjects (active ones) and topics, until the time is up or a free limit ends.
 */
export async function expandAuto({ pool, minutes = 30, batch = 2, group = 5, dry = false, resolve, reread }) {
  const taxonomy = readJson(P.taxonomy), tries = readJson(TRIES, {});
  const deadline = Date.now() + minutes * 60000, results = [], topics = [];
  const domains = taxonomy.domains.filter((d) => d.active).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  for (const d of domains) for (const s of d.subtopics) {
    if (Date.now() > deadline || results.some((r) => r.status === "stopped" || r.status === "timeup")) break;
    if (!shortWords(d.id, s.id, tries).length) continue;
    topics.push(`${d.id}/${s.id}`);
    const out = await expand({ domainId: d.id, subId: s.id, max: Infinity, batch, group, dry, pool, deadline, ...(resolve ? { resolve } : {}), ...(reread ? { reread } : {}) });
    results.push(...out.results.map((r) => ({ ...r, topic: `${d.id}/${s.id}` })));
  }
  if (Date.now() > deadline && !results.some((r) => r.status === "stopped" || r.status === "timeup")) results.push({ term: "(rest)", status: "timeup" });
  return { results, topics };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
  const auto = process.argv.includes("--auto");
  const skip = (why) => { console.log(`expand: ${why}; nothing done`); console.log(JSON.stringify({ expanded: 0, skipped: why })); process.exit(0); };
  if (readJson(P.settings).stop_all) skip("stop all is on");
  if (auto && process.env.CYCLE_ENABLED !== "true") skip("CYCLE_ENABLED is not true");
  if (auto && readJson(P.pause, { paused: false }).paused) skip("the cycle is paused");
  const pool = new Pool(readJson(P.models).models, { balance: true });
  const t0 = Date.now(), usedBefore = Object.values(pool.used).reduce((a, b) => a + b, 0); // pool.used starts with today's earlier calls
  const opts = { batch: Number(arg("batch", 2)), group: Number(arg("group", 5)), dry: process.argv.includes("--dry"), pool };
  const out = auto ? await expandAuto({ ...opts, minutes: Number(arg("minutes", 30)) })
    : await expand({ ...opts, domainId: arg("domain"), subId: arg("subtopic"), max: Number(arg("max", 40)) });
  for (const r of out.results) console.log(`${r.status.padEnd(9)} ${r.term}${r.revised ? " (revised)" : ""}${r.reason ? "  <- " + r.reason.slice(0, 200) : ""}`);
  const n = (s) => out.results.filter((r) => r.status === s).length;
  console.log(JSON.stringify({ expanded: n("expanded"), revised: out.results.filter((r) => r.revised).length, failed: n("failed"), waiting: n("waiting"), stopped: n("stopped"), timeup: n("timeup"), ...(auto ? { topics: out.topics } : { short_left: out.left }), ai_requests: Object.values(pool.used).reduce((a, b) => a + b, 0) - usedBefore, minutes: Math.round((Date.now() - t0) / 60000) }));
}
