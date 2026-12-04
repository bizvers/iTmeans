// Source rules: the page must be about the term, not merely contain its letters.
import test from "node:test";
import assert from "node:assert/strict";
import { mdnNames, isDisambiguation, resolveSource, readSource, clearWikiCache } from "./checks.mjs";

test("MDN title must name the term itself", () => {
  assert.equal(mdnNames("VRPose: angularAcceleration property", "Angular"), false);
  assert.equal(mdnNames("text-anchor", "Anchor"), false);
  assert.equal(mdnNames("<a>: The Anchor element", "Anchor"), true);
  assert.equal(mdnNames("Element: innerHTML property", "innerHTML"), true);
  assert.equal(mdnNames("HTMLElement: anchor property", "Anchor"), false);
  assert.equal(mdnNames("Window: fetch() method", "fetch()"), true);
  assert.equal(mdnNames("Fetch API", "Fetch"), true);
  assert.equal(mdnNames("Closures", "Closure"), true);
  assert.equal(mdnNames("Window: sessionStorage property", "SessionStorage"), true);
  assert.equal(mdnNames("Window: getComputedStyle() method", "GetComputedStyle"), true);
  assert.equal(mdnNames("Window: load event", "Load event"), true);
  assert.equal(mdnNames("C++", "C++"), true);
});

test("lists of same-named things are recognised, ordinary articles are not", () => {
  assert.equal(isDisambiguation("Axios commonly refers to:\n\nAxios (river)"), true);
  assert.equal(isDisambiguation("Anchor may also refer to:"), true);
  assert.equal(isDisambiguation("A cache is a store. The word commonly refers to hardware caches."), false);
});

const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => body });
const wiki = (title, extract) => json({ query: { pages: { 1: { title, extract } } } });

test("a list page and a wrong MDN page are not taken as a source", async () => {
  clearWikiCache();
  const r = await resolveSource("Axios", "web-development", async (u) => (u.includes("mozilla") ? json({ documents: [] }) : wiki("Axios", "Axios commonly refers to: a river")));
  assert.equal(r.ok, false);
  const r2 = await readSource("https://developer.mozilla.org/en-US/docs/Web/API/VRPose/angularAcceleration", "Angular", async () => json("<h1>VRPose: angularAcceleration property</h1> angular"));
  assert.equal(r2.ok, false);
});
