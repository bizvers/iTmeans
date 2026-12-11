// Admin "automation" panel: what the last hourly run did for the contribute page (content/settings/contrib-status.json).
// Read live from the ai-words branch (the cycle writes there every run), else the copy built into the page.
// The file holds only notes, counts and short contributor hashes, never a key.
const box = document.getElementById("cst");

const HI: Record<string, string> = {
  writers: "सेव की हुई चाबियों से लिखना", pull: "पेज से भेजे शब्द लाना", at: "कब", note: "संदेश",
  keys_saved: "सेव चाबियाँ", keys_used: "इस बार चलीं", skipped: "छोड़ी (ख़राब / आज सीमा ख़त्म / बंद)", topics_open: "खुले टॉपिक",
  sent: "जाँच को भेजे", today: "आज कुल", waiting_in_firestore: "Firebase में रुके", added: "जोड़े", refused: "लौटाए", deleted: "हटाए",
  never: "अभी तक कोई चक्र नहीं चला (या यह सुधार अभी main में नहीं)", none: "कोई चाबी नहीं चली",
  hash: "योगदानकर्ता", status: "हालत", tried: "लिखवाए", error: "error",
  "ok": "ठीक", "bad-key": "चाबी ख़राब", "limit": "AI सीमा ख़त्म", "unlock-failed": "ताला नहीं खुला (हमारी गड़बड़)",
};
const EN: Record<string, string> = {
  writers: "Writing with saved keys", pull: "Bringing in entries sent from the page", at: "When", note: "Note",
  keys_saved: "Saved keys", keys_used: "Used this run", skipped: "Skipped (bad / limit today / off)", topics_open: "Open topics",
  sent: "Sent for checking", today: "Today in all", waiting_in_firestore: "Waiting in Firebase", added: "Added", refused: "Refused", deleted: "Deleted",
  never: "No run yet (or this change is not in main yet)", none: "No key was used",
  hash: "Contributor", status: "Status", tried: "Written", error: "Error",
  "ok": "fine", "bad-key": "key bad", "limit": "AI limit used up", "unlock-failed": "could not unlock (our fault)",
};

const el = (tag: string, text?: string, cls?: string) => { const e = document.createElement(tag); if (text != null) e.textContent = text; if (cls) e.className = cls; return e; };

export function render(out: HTMLElement, s: any, en: boolean) {
  const L = en ? EN : HI, w = (k: string) => L[k] ?? k;
  out.replaceChildren();
  if (!s || (!s.writers && !s.pull)) { out.append(el("p", w("never"))); return; }
  for (const part of ["writers", "pull"]) {
    const p = s[part];
    if (!p) continue;
    const sec = el("div", undefined, "cst-part");
    const when = p.at ? new Date(p.at).toLocaleString(en ? "en-IN" : "hi-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
    sec.append(el("h4", `${w(part)} · ${when}`));
    if (p.note) sec.append(el("p", `${w("note")}: ${p.note}`, "cst-note"));
    const dl = el("div", undefined, "cst-nums");
    for (const k of ["keys_saved", "keys_used", "skipped", "topics_open", "sent", "today", "waiting_in_firestore", "added", "refused", "deleted"]) {
      if (p[k] == null) continue;
      const c = el("span"); c.append(el("small", w(k)), el("b", String(p[k]))); dl.append(c);
    }
    if (dl.childElementCount) sec.append(dl);
    if (part === "writers" && Array.isArray(p.report)) {
      if (!p.report.length) sec.append(el("p", w("none")));
      else {
        const tb = el("table", undefined, "wk"), head = el("tr");
        for (const k of ["hash", "status", "tried", "sent", "error"]) head.append(el("th", w(k)));
        tb.append(head);
        for (const r of p.report) {
          const tr = el("tr");
          tr.append(el("td", String(r.hash ?? "").slice(0, 6)), el("td", w(String(r.status)), r.status === "ok" ? "" : "bad"),
            el("td", String(r.written ?? "—")), el("td", String(r.sent ?? 0)), el("td", String(r.error ?? "")));
          tb.append(tr);
        }
        sec.append(tb);
      }
    }
    out.append(sec);
  }
}

if (box) {
  const out = document.getElementById("cst-out")!, en = box.dataset.lang === "en";
  const built = JSON.parse(document.getElementById("cst-build")?.textContent || "null");
  fetch(`${box.dataset.live}?t=${Date.now()}`, { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then((s) => render(out, s, en))
    .catch(() => render(out, built, en));
}
