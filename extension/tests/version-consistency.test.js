import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {updateSubtitleNotes} from "../shared/subtitle-notes.js";

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

test("visible and diagnostic versions identify the installed extension", () => {
  const version = JSON.parse(read("manifest.json")).version;
  assert.equal(JSON.parse(read("package.json")).version, version);
  assert.match(read("README.md"), new RegExp(`当前版本：\\*\\*${version.replaceAll(".", "\\.")}\\*\\*`, "u"));
  assert.match(read("content.js"), new RegExp(`contentVersion: "${version.replaceAll(".", "\\.")}"`, "u"));
  assert.match(read("launcher.js"), /extension-version"\)\.textContent = chrome\.runtime\.getManifest\(\)\.version/u);
  assert.doesNotMatch(read("sidepanel.html"), /sidepanel\.js\?v=/u);
});

test("the bundled and standalone local players contain the current shared note implementation", () => {
  const bundle = read("player-bundle.js");
  const standalone = readFileSync(new URL("../../字幕工作台.html", import.meta.url), "utf8");
  assert.ok(bundle.includes(updateSubtitleNotes.toString()));
  assert.ok(standalone.includes(bundle.replace(/<\/script/giu, "<\\/script")));
});
