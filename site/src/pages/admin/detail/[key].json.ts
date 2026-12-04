// One small file per topic for the admin page's "detail" tab, so the page itself does not carry every word.
// Not a secret (the word files are public in the repository); readers' pages never show it.
import fs from "node:fs";
import path from "node:path";
import { topicDetail } from "../../../lib/detail-status";

export const prerender = true;

export function getStaticPaths() {
  const tax = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "..", "content", "taxonomy", "taxonomy.json"), "utf8").replace(/^﻿/, ""));
  return tax.domains.flatMap((d: any) => (d.subtopics ?? []).map((s: any) => ({ params: { key: `${d.id}--${s.id}` }, props: { domain: d.id, sub: s.id } })));
}

export function GET({ props }: { props: { domain: string; sub: string } }) {
  return new Response(JSON.stringify(topicDetail(props.domain, props.sub)), { headers: { "content-type": "application/json; charset=utf-8" } });
}
