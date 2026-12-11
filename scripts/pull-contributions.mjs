// Brings the detail entries sent from the "contribute" page (Firestore collection "contributions") into
// content/prewritten/<domain>__<subtopic>__contrib.json, where agent/cycle/prewritten.mjs checks them like every full word
// (two companies other than the writer's; a failed one is dropped). User's decision, 10 Dec 2026.
// Needs the GitHub secret FIREBASE_SERVICE_ACCOUNT (a Firebase service-account JSON); without it this prints a note and does nothing.
// The key is only read from the environment, never written anywhere.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL, fileURLToPath } from "node:url";

const REPO = process.env.ITMEANS_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."); // tests use a scratch copy
export const DIR = path.join(REPO, "content/prewritten");
export const COUNT = path.join(REPO, "content/settings/contrib-count.json"); // {date, total, by: {hash: n}}: shared with agent/cycle/contrib-writers.mjs
const FIELDS = ["term", "level", "term_hi", "literal_meaning", "field_meaning_en", "effect", "effect_flow", "usage", "example", "caution", "related"];
const AI = /^google-ai-studio\/gemini-[a-z0-9.-]{1,40}$/;
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, "")); } catch { return d; } };

/**
 * What the last run of a contribution step did, in content/settings/contrib-status.json (public: notes, counts and contributor
 * hashes only, never a key), so a problem can be seen without the GitHub log. part = "writers" | "pull".
 */
export function noteStatus(part, info) {
  const f = path.join(REPO, "content/settings/contrib-status.json");
  const cur = readJson(f, {});
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ ...cur, [part]: { at: new Date().toISOString(), ...info } }, null, 1) + "\n");
}

const say = (o) => { console.log(JSON.stringify(o)); noteStatus("pull", o); };

/** Short, stable, not reversible: the only thing that ties a published word to a contributor. */
export const contributorHash = (uid) => crypto.createHash("sha256").update(String(uid)).digest("hex").slice(0, 12);

/**
 * docs: [{name, uid, wordId, term, topic, ai, entry(string)}]. Returns the entries to add per file, the docs to delete
 * (taken, or refused for good) and the new day counts. Docs over the TOTAL daily cap stay in Firestore for the next day.
 */
export function sortOut(docs, { counts, date, perUser = 100, total = 1000 }) {
  const c = counts?.date === date ? { ...counts, by: { ...counts.by } } : { date, total: 0, by: {} };
  const files = {}, remove = [], refused = [];
  for (const d of docs) {
    if (c.total >= total) break;
    const h = contributorHash(d.uid);
    const refuse = (why) => { refused.push({ term: d.term, why }); remove.push(d.name); };
    if ((c.by[h] ?? 0) >= perUser) { refuse("contributor's daily limit"); continue; }
    if (!AI.test(String(d.ai))) { refuse("unknown AI"); continue; }
    const [dom, sub] = String(d.topic).split("/");
    if (!/^[a-z0-9-]+$/.test(dom ?? "") || !/^[a-z0-9-]+$/.test(sub ?? "")) { refuse("bad topic"); continue; }
    let e; try { e = JSON.parse(d.entry); } catch { refuse("not JSON"); continue; }
    if (!e || typeof e !== "object" || Array.isArray(e) || e.term !== d.term) { refuse("entry does not match the word"); continue; }
    const clean = Object.fromEntries(FIELDS.filter((f) => f in e).map((f) => [f, e[f]]));
    (files[`${dom}__${sub}__contrib.json`] ??= []).push({ id: String(d.wordId), ...clean, _writer: `contrib-${h}/${d.ai}` });
    c.by[h] = (c.by[h] ?? 0) + 1; c.total++;
    remove.push(d.name);
  }
  return { files, remove, refused, counts: c };
}

/** Adds entries to the waiting files (one entry per word id; what already waits stays). */
export function writeFiles(files, dir = DIR) {
  fs.mkdirSync(dir, { recursive: true });
  let added = 0;
  for (const [name, entries] of Object.entries(files)) {
    const f = path.join(dir, name), cur = readJson(f, { keepFailed: false, entries: [] });
    const have = new Set(cur.entries.map((e) => e.id));
    for (const e of entries) if (!have.has(e.id)) { cur.entries.push(e); have.add(e.id); added++; }
    fs.writeFileSync(f, JSON.stringify({ ...cur, keepFailed: false }, null, 1) + "\n");
  }
  return added;
}

// ---------------------------------------------------------------- Firestore REST with a service account
export async function token(sa) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "RS256", typ: "JWT" }), body = b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/datastore", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const sig = crypto.createSign("RSA-SHA256").update(`${head}.${body}`).sign(sa.private_key, "base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${head}.${body}.${sig}` });
  if (!r.ok) throw new Error(`sign-in to Google answered ${r.status}`);
  return (await r.json()).access_token;
}
export const plain = (f) => Object.fromEntries(Object.entries(f ?? {}).map(([k, v]) => [k, v.stringValue ?? v.integerValue ?? v.doubleValue ?? null]));

async function main() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) { say({ note: "FIREBASE_SERVICE_ACCOUNT not set; contributions not pulled", added: 0 }); return; }
  const settings = readJson(path.join(REPO, "content/settings/settings.json"), {});
  if (settings.stop_all) { say({ note: "stop all is on", added: 0 }); return; }
  const sa = JSON.parse(raw), t = await token(sa), H = { authorization: `Bearer ${t}` };
  const base = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;
  const docs = [];
  for (let page = "", i = 0; i < 20; i++) {
    const r = await fetch(`${base}/contributions?pageSize=300${page ? `&pageToken=${page}` : ""}`, { headers: H });
    if (!r.ok) throw new Error(`Firestore answered ${r.status}`);
    const j = await r.json();
    for (const d of j.documents ?? []) docs.push({ name: d.name, ...plain(d.fields) });
    if (!(page = j.nextPageToken)) break;
  }
  docs.sort((a, b) => Number(a.at ?? 0) - Number(b.at ?? 0));
  const date = new Date().toISOString().slice(0, 10);
  const c = settings.contribute ?? {};
  const out = sortOut(docs, { counts: readJson(COUNT, {}), date, perUser: c.per_user_daily ?? 100, total: c.total_daily ?? 1000 });
  const added = writeFiles(out.files);
  fs.writeFileSync(COUNT, JSON.stringify(out.counts, null, 1) + "\n");
  // delete only after the files are written: a failure above leaves everything in Firestore for the next run
  let deleted = 0;
  for (let i = 0; i < out.remove.length; i += 400) {
    const writes = out.remove.slice(i, i + 400).map((name) => ({ delete: name }));
    const r = await fetch(`${base.replace(/\/documents$/, "")}/documents:commit`, { method: "POST", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify({ writes }) });
    if (r.ok) deleted += writes.length; else console.error(`delete answered ${r.status}`);
  }
  say({ waiting_in_firestore: docs.length, added, refused: out.refused.length, deleted, today: out.counts.total });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => { say({ note: `contributions not pulled: ${e.message}`, added: 0 }); });
}
