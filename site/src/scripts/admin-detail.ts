// Admin "detail" tab: one topic's words by standing for the detailed stage, with filter buttons. Read-only.
const panel = document.getElementById("p-detail");
if (panel) {
  const I = JSON.parse(panel.dataset.i18n!);
  const sel = panel.querySelector<HTMLSelectElement>("#dt-topic")!;
  const count = panel.querySelector<HTMLElement>("#dt-count")!, bar = panel.querySelector<HTMLProgressElement>("#dt-bar")!;
  const filters = panel.querySelector<HTMLElement>("#dt-filters")!, list = panel.querySelector<HTMLElement>("#dt-list")!;
  type Row = [string, "done" | "ready" | "stuck" | "short", string];
  const PAGE = 50, cache = new Map<string, Row[]>();
  let rows: Row[] = [], kind = "all", limit = PAGE, loaded = "";
  const el = (tag: string, cls?: string, text?: string) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (cls: string, text: string, onClick: () => void) => { const b = el("button", cls, text) as HTMLButtonElement; b.type = "button"; b.addEventListener("click", onClick); return b; };

  function draw() {
    const n = (k: string) => (k === "all" ? rows.length : rows.filter((r) => r[1] === k).length);
    count.textContent = `${I.of} ${n("done")} / ${rows.length}`;
    bar.max = rows.length || 1; bar.value = n("done");
    filters.replaceChildren(...["all", "done", "ready", "stuck", "short"].map((k) => {
      const b = button("btn", `${I[k]} (${n(k)})`, () => { kind = k; limit = PAGE; draw(); });
      b.setAttribute("aria-pressed", String(k === kind));
      return b;
    }));
    const shown = rows.filter((r) => kind === "all" || r[1] === kind);
    list.replaceChildren(...shown.slice(0, limit).map(([term, status, why]) => {
      const row = el("div", "dt-row");
      row.append(el("b", undefined, term), el("span", "why", I.why[why] ?? why), el("span", `dt-tag ${status}`, I[status]));
      return row;
    }));
    if (!shown.length) list.append(el("p", "desc", I.none));
    if (shown.length > limit) list.append(button("lnk", `${I.more} (${shown.length - limit})`, () => { limit += PAGE; draw(); }));
  }

  async function load() {
    const key = sel.value;
    if (!key || key === loaded) return;
    list.textContent = I.loading;
    try {
      if (!cache.has(key)) {
        const r = await fetch(`${panel!.dataset.url}${key}.json`);
        if (!r.ok) throw new Error(String(r.status));
        cache.set(key, await r.json());
      }
      if (sel.value !== key) return; // another topic was chosen meanwhile
      rows = cache.get(key)!; loaded = key; limit = PAGE; draw();
    } catch { loaded = ""; filters.replaceChildren(); list.textContent = I.error; }
  }

  sel.addEventListener("change", () => { void load(); });
  document.getElementById("tab-detail")?.addEventListener("click", () => { void load(); });
  if (location.hash === "#detail") void load();
}
