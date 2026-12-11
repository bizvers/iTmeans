// "Contribute" page: the reader's own AI (their key, kept only in this browser) writes detail entries automatically.
// Nothing here lets the reader type or change an entry: the page asks the AI, checks the reply with the same code rules
// as the hourly cycle (agent/cycle/checks.mjs codeCheck + detailQualityCheck), and sends it. The hourly cycle checks it again
// with two AI companies other than the writer's before anything is published.
import { getAccount, type SavedKey } from "../lib/account";

const root = document.getElementById("contrib");
const KEY = "itmeans-ai-key", DAY = "itmeans-contrib-day", SENT = "itmeans-contrib-sent";
const MODELS = ["gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];
const GAP_MS = 6000; // free Gemini keys allow only a few requests a minute
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch {} }, del: (k: string) => { try { localStorage.removeItem(k); } catch {} } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);

type Word = [string, string, string, string, string]; // id, term, "domain/sub", pronunciation, Hindi meaning
const DEVA = /[ऀ-ॿ]/, LATIN = /[A-Za-z]/, DIGITS = /[0-9०-९]|%|प्रतिशत|percent/i;
const BI = ["literal_meaning", "effect", "usage", "example", "caution"];
const FIELDS = ["term", "level", "term_hi", "literal_meaning", "field_meaning_en", "effect", "effect_flow", "usage", "example", "caution", "related"];

/** The code rules of the cycle, for one written entry. [] = fine. */
export function problems(e: any, w: Word): string[] {
  const bad: string[] = [];
  const s = (v: any) => (typeof v === "string" ? v.trim() : "");
  if (!["basic", "advanced"].includes(e.level)) bad.push("level must be basic or advanced");
  for (const f of BI) {
    if (!s(e[f]?.hi) || !s(e[f]?.en)) { bad.push(`${f}: both hi and en are required`); continue; }
    if (!DEVA.test(e[f].hi)) bad.push(`${f}.hi must be in Devanagari`);
    if (!LATIN.test(e[f].en)) bad.push(`${f}.en must be in English`);
  }
  if (!s(e.field_meaning_en) || !LATIN.test(e.field_meaning_en)) bad.push("field_meaning_en is required, in English");
  if (!Array.isArray(e.effect_flow) || e.effect_flow.length !== 3 || !e.effect_flow.every((x: any) => s(x?.hi) && s(x?.en))) bad.push("effect_flow needs exactly 3 steps in hi and en");
  if (DIGITS.test(JSON.stringify([e.effect, e.effect_flow]))) bad.push("effect and effect_flow must have no numbers or percentages");
  if (!Array.isArray(e.related) || e.related.length < 2 || e.related.length > 5 || !e.related.every((x: any) => s(x))) bad.push("related needs 2 to 5 English terms");
  const bare = (v: any) => String(v ?? "").toLowerCase().replace(/\([^)]*\)/g, "").replace(/[\s\p{P}\p{S}]/gu, "");
  const same = (a: any, b: any) => { const x = bare(a), y = bare(b); return !!x && !!y && (x.includes(y) || y.includes(x)); };
  if (bare(e.literal_meaning?.hi) === bare(w[3]) || bare(e.literal_meaning?.en) === bare(w[1])) bad.push("literal_meaning must explain the words, not repeat the term");
  if (same(e.effect?.hi, w[4]) || same(e.effect?.en, e.field_meaning_en)) bad.push("effect must say what changes, not repeat the meaning");
  const ex = String(e.example?.en ?? "");
  if (/[;{}]|=>/.test(ex) || ex.trim().split(/\s+/).length < 4) bad.push("example.en must be a sentence, not code");
  return bad;
}

/** Only the known fields, each text at most 600 characters: nothing else ever leaves the page. */
function clean(e: any) {
  const cut = (v: any): any => typeof v === "string" ? v.slice(0, 600) : Array.isArray(v) ? v.slice(0, 5).map(cut) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => k === "hi" || k === "en").map(([k, x]) => [k, cut(x)])) : v;
  return Object.fromEntries(FIELDS.filter((f) => f in e).map((f) => [f, cut(e[f])]));
}

async function hash(uid: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(uid));
  return [...new Uint8Array(b)].slice(0, 6).map((x) => x.toString(16).padStart(2, "0")).join("");
}

class AiError extends Error { constructor(public kind: "limit" | "key" | "other", msg: string) { super(msg); } }
let model = MODELS[0];
async function askGemini(key: string, prompt: string): Promise<string> {
  for (let i = MODELS.indexOf(model); i < MODELS.length; i++) {
    model = MODELS[i];
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature: 0.4 } }),
    });
    if (r.status === 404) continue; // this model is not offered to this key: the next one
    if (r.status === 429) throw new AiError("limit", "429");
    if (r.status === 400 || r.status === 401 || r.status === 403) throw new AiError("key", String(r.status));
    if (!r.ok) throw new AiError("other", String(r.status));
    const j = await r.json();
    return (j.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("");
  }
  throw new AiError("other", "no model");
}
/** Locks the key with iTmeans' public key (RSA-OAEP, SHA-256): only the hourly cycle, which holds the private key, can open it. */
async function lock(key: string, spkiB64: string) {
  const der = Uint8Array.from(atob(spkiB64), (c) => c.charCodeAt(0));
  const pub = await crypto.subtle.importKey("spki", der, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const enc = new Uint8Array(await crypto.subtle.encrypt({ name: "RSA-OAEP" }, pub, new TextEncoder().encode(key)));
  return btoa(String.fromCharCode(...enc));
}
/** One small request (the list of models) to see that the key is real before it is kept. */
async function keyWorks(key: string) {
  try { const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { headers: { "x-goog-api-key": key } }); return r.ok || r.status === 429; }
  catch { return false; }
}
const parse = (t: string) => { try { return JSON.parse(t.replace(/^```(json)?|```$/gm, "").trim()); } catch { return null; } };

(async () => {
  if (!root) return;
  const $ = (id: string) => document.getElementById(id) as any;
  const cfg = JSON.parse($("c-data").textContent);
  const T = cfg.T;
  const acc = await getAccount();
  const data = await fetch(cfg.data).then((r) => r.json()).catch(() => ({ topics: {}, words: [], stats: {} }));
  let user: { uid: string; email: string } | null = null, running = false;

  const keyBox = $("c-key") as HTMLInputElement;
  keyBox.value = store.get(KEY) ?? "";
  keyBox.addEventListener("change", () => store.set(KEY, keyBox.value.trim()));
  $("c-forget").addEventListener("click", async () => {
    store.del(KEY); keyBox.value = "";
    if (saved) { await acc?.deleteSavedKey().catch(() => {}); saved = null; stop(T.savedOff); }
  });

  const day = () => { const d = JSON.parse(store.get(DAY) ?? "{}"); return d.date === today() ? d : { date: today(), written: 0, sent: 0 }; };
  const sentIds = new Set<string>(JSON.parse(store.get(SENT) ?? "[]"));
  const show = () => { const d = day(); $("c-n-written").textContent = d.written; $("c-n-sent").textContent = d.sent; $("c-limit").textContent = T.limit.replace("{n}", cfg.limit); };
  const bump = (k: "written" | "sent") => { const d = day(); d[k]++; store.set(DAY, JSON.stringify(d)); show(); };
  const msg = (t: string) => { $("c-msg").textContent = t; };
  show();

  const list = $("c-list") as HTMLUListElement;
  const row = (term: string) => { const li = document.createElement("li"); const a = document.createElement("span"); a.textContent = term; const p = document.createElement("span"); li.append(a, p); list.append(li); return (st: keyof typeof T.st) => { p.className = `pill ${st}`; p.textContent = T.st[st]; }; };

  const go = $("c-go") as HTMLButtonElement;
  const keep = $("c-keep") as HTMLInputElement;
  let saved: SavedKey | null = null; // the key kept (locked) with us, so the hourly cycle works without this page
  const setOn = (on: boolean) => { go.classList.toggle("on", on); go.textContent = on ? `■ ${T.stop}` : `▶ ${T.start}`; };
  const showSaved = () => {
    if (!saved?.on) return;
    setOn(true);
    msg(saved.status === "bad-key" ? T.savedBad : saved.status === "limit" ? T.savedLimit : T.savedOn);
    if (saved.day === today()) $("c-n-sent").textContent = saved.sent ?? 0;
  };
  keep.addEventListener("change", () => { $("c-keepnote").textContent = keep.checked ? T.keepNote : T.noKeep; });
  function stop(text?: string) { running = false; setOn(false); if (text) msg(text); }
  go.addEventListener("click", async () => {
    if (running) return stop(T.runNote);
    if (saved?.on) { await acc!.deleteSavedKey().catch(() => {}); saved = null; return stop(T.savedOff); }
    if (!user) { document.querySelector<HTMLElement>("[data-open-signin]")?.click(); return; }
    const key = keyBox.value.trim();
    if (!key) { msg(T.needKey); keyBox.focus(); return; }
    store.set(KEY, key);
    if (keep.checked) {
      if (!(await keyWorks(key))) return msg(T.badKey);
      try { await acc!.saveKey(await lock(key, cfg.publicKey), true); }
      catch (e: any) { return msg(`${T.saveFail} (${e?.code ?? e?.message ?? "error"})`); }
      saved = { on: true, at: Date.now(), status: "ok" };
      return showSaved();
    }
    running = true; setOn(true); msg(T.runNote);
    run(key);
  });

  acc?.onUser(async (u) => {
    user = u; $("c-out").hidden = !!u; $("c-in").hidden = !u;
    if (u) {
      $("c-s1").textContent = T.s1in; $("c-email").textContent = u.email; $("c-n-pub").textContent = data.stats?.[await hash(u.uid)] ?? 0;
      saved = await acc.getSavedKey().catch(() => null); showSaved();
    } else { $("c-s1").textContent = T.s1; saved = null; stop(); }
  });

  function nextGroup(): Word[] {
    const open = (data.words as Word[]).filter((w) => !sentIds.has(w[0]));
    if (!open.length) return [];
    const topic = open[Math.floor(Math.random() * open.length)][2];
    return open.filter((w) => w[2] === topic).sort(() => Math.random() - 0.5).slice(0, 5);
  }
  const promptFor = (ws: Word[], objections = "") => {
    const [d, s] = data.topics[ws[0][2]] ?? ws[0][2].split("/");
    const terms = ws.map((w) => `- "${w[1]}" (Hindi pronunciation: ${w[3]}; Hindi meaning: ${w[4]})`).join("\n");
    return cfg.prompt.replaceAll("{{domain}}", () => d).replaceAll("{{subtopic}}", () => s) // a function: "$" in a text stays as it is
      .replaceAll("{{terms}}", () => terms).replaceAll("{{objections}}", () => objections);
  };

  async function send(w: Word, e: any) {
    await acc!.contribute({ wordId: w[0], term: w[1], topic: w[2], ai: `google-ai-studio/${model}`, entry: clean(e) });
    sentIds.add(w[0]); store.set(SENT, JSON.stringify([...sentIds].slice(-5000))); bump("sent");
  }

  async function run(key: string) {
    try {
      while (running) {
        if (day().sent >= cfg.limit) return stop(T.done);
        const ws = nextGroup();
        if (!ws.length) return stop(T.noWords);
        list.replaceChildren();
        const marks = new Map(ws.map((w) => [w[0], row(w[1])]));
        ws.forEach((w) => marks.get(w[0])!("writing"));
        const got = parse(await askGemini(key, promptFor(ws)));
        const by = new Map<string, any>((got?.entries ?? []).map((e: any) => [String(e.term).toLowerCase(), e]));
        for (const w of ws) {
          if (!running) return;
          let e = by.get(w[1].toLowerCase()), bad = e ? problems(e, w) : ["no entry"];
          if (e) bump("written");
          if (bad.length) { // one rewrite with the objections, like the hourly cycle
            marks.get(w[0])!("retry");
            await sleep(GAP_MS);
            const again = parse(await askGemini(key, promptFor([w], `A checker objected to your previous version of this entry. Fix these: ${bad.join("; ")}\nYour previous version: ${JSON.stringify(e ?? {})}`)));
            e = (again?.entries ?? [])[0]; bad = e ? problems(e, w) : ["no entry"];
          }
          if (bad.length) { marks.get(w[0])!("fail"); sentIds.add(w[0]); continue; }
          await send(w, e);
          marks.get(w[0])!("sent");
        }
        await sleep(GAP_MS);
      }
    } catch (err) {
      if (err instanceof AiError) return stop(err.kind === "limit" ? T.aiLimit : err.kind === "key" ? T.badKey : T.runNote);
      const e = err as any;
      stop(e?.message === "daily-limit" ? T.done : `${T.saveFail} (${e?.code ?? e?.message ?? "error"})`);
    }
  }
})();
