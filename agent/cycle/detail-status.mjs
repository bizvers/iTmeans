// Where a published word stands for the detailed (full) stage. Shown ONLY in the admin page, and used by expand.mjs to pick
// words, so both always agree. Pure (no Node imports): it is also bundled into the site build.
//   done  = the detail fields are filled
//   short = not ready: no source, a doubtful source (content/settings/doubtful-sources.json), or meaning not yet AI-checked
//   stuck = expansion was tried and did not pass
//   ready = waiting for expansion

/** The failure text of expand.mjs, reduced to a few kinds the admin page can name in its own language. */
export function stuckKind(reason = "") {
  if (/no trusted source/i.test(reason)) return "source";
  if (/back-translation/i.test(reason)) return "meaning-mismatch";
  if (/writer|JSON/i.test(reason)) return "reply";
  if (/Devanagari|detail fields|must|empty|missing|level/i.test(reason)) return "format";
  return "objection";
}

export function detailStatus(w, { tries = {}, why = {}, doubtful = {} } = {}) {
  if (w.effect != null && w.literal_meaning != null) return { status: "done", why: "" };
  if (!w.source_url) return { status: "short", why: "no-source" };
  const bad = doubtful[`${w.source_url} ${w.term}`]; // a word whose source is changed later is no longer on the list
  if (bad) return { status: "short", why: bad };
  if (!w.checked_by?.length) return { status: "short", why: "unreviewed" };
  if (tries[w.id] > 0) return { status: "stuck", why: stuckKind(why[w.id]) };
  return { status: "ready", why: "" };
}
