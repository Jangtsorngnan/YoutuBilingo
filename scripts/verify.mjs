import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
if (args.length > 1 || args.some(arg => arg !== "--quick")) {
  console.error("用法：node scripts/verify.mjs [--quick]");
  process.exit(2);
}

const quick = [
  "bilibili-startup", "playback-refresh", "video-lifecycle",
  "youtube-compact-panel", "youtube-panel-experience", "youtube-performance",
  "merged-subtitle-import", "youtube-merged-export", "version-consistency",
].map(name => join("extension", "tests", name + ".test.js"));
const allTests = dir => readdirSync(join(cwd, dir))
  .filter(name => name.endsWith(".test.js")).sort().map(name => join(dir, name));

function run(argv) {
  const result = spawnSync(process.execPath, argv, { cwd, stdio: "inherit" });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const isQuick = args.includes("--quick");
console.log(isQuick ? "快检：字幕跟随、面板、设置、导入导出及性能" : "全量回归：主扩展及 Word Hint");
run(["scripts/build-player.mjs"]);
run(["--test", "--test-reporter=dot", ...(isQuick
  ? quick : [...allTests("extension/tests"), ...allTests("word-hint/tests")])]);
console.log(isQuick ? "快检通过" : "全量回归通过");
