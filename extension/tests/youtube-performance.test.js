import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("YouTube KTV paint can skip repeated caption layout reads after fitting without changing word colors", () => {
  const window = {};
  let styleReads = 0;
  runInNewContext(readFileSync(new URL("../overlay-renderer.js", import.meta.url), "utf8"), {
    window,
    getComputedStyle(node) { styleReads++; return node.style; }
  });
  const renderer = window.__vcOverlayRenderer;
  const style = { ktvActiveColor: "#f00", ktvInactiveColor: "#999" };
  const track = () => {
    const line = { style: { fontSize: "22px" }, __vcLayoutText: "one two",
      __vcLayoutKey: "240|600 22px Arial|one two|undefined",
      parentElement: { clientWidth: 240, style: {} } };
    return { lastActive: -2, nodes: [0, 1].map(start => ({ start, node: { parentElement: line, style: {} } })) };
  };
  const samples = Array.from({ length: 120 }, (_, i) => i / 60);
  const baseline = track();
  const snapshots = () => samples.map(time => {
    renderer.paintKtv(baseline, time, style);
    return baseline.nodes.map(entry => entry.node.style.color);
  });
  const expected = snapshots();
  assert.equal(styleReads, 240, "baseline performs 2 style reads per frame");
  const optimized = track();
  styleReads = 0;
  const actual = samples.map(time => {
    renderer.paintKtv(optimized, time, style, { layout: false });
    return optimized.nodes.map(entry => entry.node.style.color);
  });
  assert.equal(styleReads, 0, "fitted path performs no duplicate style reads");
  assert.deepEqual(actual, expected);
  assert.match(readFileSync(new URL("../content.js", import.meta.url), "utf8"), /paintKtv\(line, time, overlayState\.style, \{ layout: false \}\)/u);
});
