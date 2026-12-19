import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

for (const [file, name, call, context] of [
  ["content.js", "activeCue", "activeCue(cues, time)", cues => ({ cues })],
  ["bilibili-content.js", "activeCue", "activeCue(time)", cues => ({ overlayState: { cues } })],
  ["sidepanel.js", "findActiveCue", "findActiveCue(time)", cues => ({ state: { timedCues: cues } })]
]) {
  test(`${file} respects exact end, silence and overlapping-cue expiry`, () => {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const start = source.indexOf(`function ${name}(`);
    const end = source.indexOf("\nfunction ", start + 1);
    assert.ok(start >= 0 && end > start);
    const cues = [{ id: 1, start: 1, end: 4 }, { id: 2, start: 2, end: 3 }, { id: 3, start: 6, end: 7 }];
    const at = time => runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8") + `\n${source.slice(start, end)}\n${call}`, { window: {}, ...context(cues), time });
    assert.equal(at(0.9), null);
    assert.equal(at(1).id, 1);
    assert.equal(at(2).id, 2);
    assert.equal(at(2.99).id, 2);
    assert.equal(at(3), null);
    assert.equal(at(5.9), null);
    assert.equal(at(6).id, 3);
    assert.equal(at(7), null);
    assert.equal(at(100), null);
  });
}
