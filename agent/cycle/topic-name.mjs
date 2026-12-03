// "Is this the same topic under a slightly different name?" Used by the cycle (short.mjs) and by the admin page in the browser,
// so this file must stay pure (no Node imports). "Competition Law" = "Competition Act, 2002"; "AI in Healthcare" = "Healthcare AI".
const NOISE = new Set(["law", "laws", "act", "acts", "the", "of", "in", "and", "for", "to"]);

export function nameKey(en) {
  const words = String(en ?? "").toLowerCase().replace(/\([^)]*\)/g, " ").split(/[^a-z0-9+#]+/)
    .filter((w) => w && !NOISE.has(w) && !/^(18|19|20)\d\d$/.test(w));
  return words.sort().join(" ") || String(en ?? "").trim().toLowerCase();
}

/**
 * Suggestions still waiting for the admin, per subject: {domainId: {open: [...], dismissed: [...]}}.
 * Left out: names that are already a topic of the subject, and repeats of a name. A dismissed name also hides its variants.
 */
export function sortSuggestions(suggestions, domains, dismissed = []) {
  const gone = new Set(dismissed);
  const out = {};
  for (const d of domains) {
    const mine = suggestions.filter((s) => s.domain === d.id);
    const have = new Set(d.subtopics.map((s) => nameKey(s.en)));
    const ids = new Set(d.subtopics.map((s) => s.id));
    const open = [], off = [], seen = new Set();
    for (const s of mine) if (gone.has(`${d.id}/${s.id}`) && !seen.has(nameKey(s.en))) { seen.add(nameKey(s.en)); off.push(s); }
    for (const s of mine) {
      const k = nameKey(s.en);
      if (gone.has(`${d.id}/${s.id}`) || ids.has(s.id) || have.has(k) || seen.has(k)) continue;
      seen.add(k); open.push(s);
    }
    out[d.id] = { open, dismissed: off };
  }
  return out;
}
