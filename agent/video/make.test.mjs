// Run: node --test agent/video
import test from "node:test";
import assert from "node:assert/strict";
import { wavSeconds } from "./make.mjs";
import { termLayout } from "../../video/template/build.mjs";

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const chunk = (id, body) => Buffer.concat([Buffer.from(id, "ascii"), u32(body.length), body, Buffer.alloc(body.length % 2)]);
// a mono 16-bit 24 kHz WAV of `seconds`, with optional chunks between "fmt " and "data"
function wav(seconds, between = []) {
  const sr = 24000, fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0); fmt.writeUInt16LE(1, 2); fmt.writeUInt32LE(sr, 4); fmt.writeUInt32LE(sr * 2, 8); fmt.writeUInt16LE(2, 12); fmt.writeUInt16LE(16, 14);
  const body = Buffer.concat([Buffer.from("WAVE"), chunk("fmt ", fmt), ...between, chunk("data", Buffer.alloc(Math.round(seconds * sr) * 2))]);
  return Buffer.concat([Buffer.from("RIFF"), u32(body.length), body]);
}
// what ffmpeg writes before "data" (encoder name), as in the lines ttsBatch cuts
const list = chunk("LIST", Buffer.concat([Buffer.from("INFO"), chunk("ISFT", Buffer.from("Lavf61.7.100\0"))]));

test("wavSeconds reads a plain 44-byte header", () => assert.equal(wavSeconds(wav(2.5)), 2.5));
test("wavSeconds skips a LIST chunk before data (lines cut by ffmpeg)", () => assert.equal(wavSeconds(wav(8.39, [list])), 8.39));
test("wavSeconds refuses a file with no data chunk", () => assert.throws(() => wavSeconds(wav(1).subarray(0, 36))));

test("termLayout keeps short terms on one line at the usual sizes", () => {
  assert.deepEqual(termLayout("Phishing"), { lines: ["Phishing"], size: 132, dy: 0 });
  assert.deepEqual(termLayout("Aperture value"), { lines: ["Aperture value"], size: 104, dy: 0 });
});
test("termLayout puts a term too wide for one line on two lines and moves the rest down", () => {
  assert.deepEqual(termLayout("Brute-force attack"), { lines: ["Brute-force", "attack"], size: 104, dy: 109 });
  assert.deepEqual(termLayout("Two-factor authentication"), { lines: ["Two-factor", "authentication"], size: 104, dy: 109 });
});
test("termLayout shrinks one long word that has no space", () => assert.deepEqual(termLayout("Canonicalization"), { lines: ["Canonicalization"], size: 95, dy: 0 }));
