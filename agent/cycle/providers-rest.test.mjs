// A model that answers "too many requests" (HTTP 429) rests and is asked again, instead of being dropped for the whole run.
import test from "node:test";
import assert from "node:assert/strict";
import { Pool } from "./providers.mjs";

const rows = [
  { service: "mock", model: "a", company: "A", role: ["checker"], daily_limit: null },
  { service: "mock", model: "b", company: "B", role: ["checker"], daily_limit: null },
];

test("a 429 model rests and is asked again; the request waits instead of failing", async () => {
  let calls = 0;
  const mock = (row) => { calls++; if (calls <= 1) throw new Error("mock HTTP 429"); return `ok from ${row.model}`; };
  const pool = new Pool([rows[0]], { mock, dryRun: true, restMs: 20 });
  const r = await pool.ask("checker", "x");
  assert.equal(r.text, "ok from a");
  assert.equal(pool.benched.size, 0);
});

test("while one model rests, the other company answers at once", async () => {
  const mock = (row) => { if (row.model === "a") throw new Error("mock HTTP 429"); return "ok"; };
  const pool = new Pool(rows, { mock, dryRun: true, restMs: 60000 });
  const t = Date.now();
  assert.equal((await pool.ask("checker", "x")).row.model, "b");
  assert.ok(Date.now() - t < 1000);
});

test("a model that keeps answering 429 is dropped after a few tries; other errors drop it at once", async () => {
  const pool = new Pool([rows[0]], { mock: () => { throw new Error("mock HTTP 429"); }, dryRun: true, restMs: 5 });
  await assert.rejects(pool.ask("checker", "x"), /no model available/);
  const broken = new Pool([rows[0]], { mock: () => { throw new Error("mock HTTP 500"); }, dryRun: true, restMs: 5 });
  await assert.rejects(broken.ask("checker", "x"), /no model available/);
  assert.ok(broken.benched.has("mock/a"));
});
