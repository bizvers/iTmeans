// Build-time reading of each word's standing for the detailed stage, for the admin page only (rules: agent/cycle/detail-status.mjs).
import fs from "node:fs";
import path from "node:path";
import { wordsIn } from "../../../agent/cycle/words-store.mjs";
import { detailStatus } from "../../../agent/cycle/detail-status.mjs";

const CONTENT = path.resolve(process.cwd(), "..", "content");
const read = (f: string) => { try { return JSON.parse(fs.readFileSync(path.join(CONTENT, "settings", f), "utf8").replace(/^﻿/, "")); } catch { return {}; } };
let ctx: any;

/** [[term, status, why], ...] of one topic, A to Z. */
export function topicDetail(domain: string, sub: string): [string, string, string][] {
  ctx ??= { tries: read("expand-tries.json"), why: read("expand-why.json"), doubtful: read("doubtful-sources.json") };
  return (wordsIn(path.join(CONTENT, "words"), domain, sub) as { w: any }[])
    .filter(({ w }) => w.status === "published")
    .map(({ w }) => { const s = detailStatus(w, ctx); return [w.term, s.status, s.why] as [string, string, string]; })
    .sort((a, b) => a[0].localeCompare(b[0]));
}
