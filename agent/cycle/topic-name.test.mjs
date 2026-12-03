import { test } from "node:test";
import assert from "node:assert/strict";
import { nameKey, sortSuggestions } from "./topic-name.mjs";

test("name variants give one key", () => {
  assert.equal(nameKey("Competition Law"), nameKey("Competition Act, 2002"));
  assert.equal(nameKey("Prevention of Money Laundering Law (PMLA, 2002)"), nameKey("Prevention of Money Laundering Act, 2002"));
  assert.equal(nameKey("AI in Healthcare"), nameKey("Healthcare AI"));
  assert.notEqual(nameKey("C++"), nameKey("C#"));
});

test("open list leaves out existing topics, repeats and dismissed names", () => {
  const domains = [{ id: "law", subtopics: [{ id: "competition-act", en: "Competition Act, 2002" }] }];
  const sug = [
    { domain: "law", id: "competition-law", en: "Competition Law" },
    { domain: "law", id: "sports-law", en: "Sports Law" },
    { domain: "law", id: "law-of-sports", en: "Law of Sports" },
    { domain: "law", id: "tax-law", en: "Tax Law" },
    { domain: "law", id: "tax-act", en: "Tax Act" },
    { domain: "law", id: "media-law", en: "Media Law" },
  ];
  const r = sortSuggestions(sug, domains, ["law/tax-law"]).law;
  assert.deepEqual(r.open.map((s) => s.id), ["sports-law", "media-law"]);
  assert.deepEqual(r.dismissed.map((s) => s.id), ["tax-law"]);
});
