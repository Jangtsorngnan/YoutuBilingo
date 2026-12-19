import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bilibiliSubtitleUrl, bilibiliVideoFromUrl, parseBilibiliSubtitle, readBilibiliSubtitleTrack } from "../shared/bilibili.js";
import { fetchBilibiliSubtitlePage, inspectBilibiliPage } from "../shared/bilibili-page.js";

test("extension injects the Bilibili panel and exposes its iframe assets", () => {
  const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.ok(manifest.content_scripts.some((entry) => entry.js.includes("bilibili-content.js") &&
    entry.matches.includes("https://www.bilibili.com/*")));
  assert.ok(manifest.web_accessible_resources.some((entry) => entry.resources.includes("sidepanel.html") &&
    entry.matches.includes("https://www.bilibili.com/*")));
});

test("Bilibili URL and multi-part video keep separate identities", () => {
  assert.deepEqual(bilibiliVideoFromUrl("https://www.bilibili.com/video/BV1abc123?p=2"), {
    site: "bilibili", videoKey: "BV1abc123", page: 2, videoId: "bili:bv1abc123:p2"
  });
  assert.equal(bilibiliVideoFromUrl("https://www.youtube.com/watch?v=abc"), null);
  assert.equal(bilibiliVideoFromUrl("https://www.bilibili.com/"), null);
});

test("Bilibili subtitle JSON preserves cue times and rejects foreign URLs", () => {
  assert.equal(bilibiliSubtitleUrl("//aisubtitle.hdslb.com/bfs/subtitle/test.json"),
    "https://aisubtitle.hdslb.com/bfs/subtitle/test.json");
  assert.throws(() => bilibiliSubtitleUrl("https://example.com/file.json"), /不可信/u);
  assert.deepEqual(parseBilibiliSubtitle({ body: [
    { from: 1.2, to: 2.8, content: "你好" },
    { from: 3, to: 4, content: "世界" }
  ] }).map(({ start, end, text }) => ({ start, end, text })), [
    { start: 1.2, end: 2.8, text: "你好" },
    { start: 3, end: 4, text: "世界" }
  ]);
  assert.throws(() => parseBilibiliSubtitle('{"code":-403,"message":"访问被拒绝"}'), /访问被拒绝.*-403/u);
  assert.throws(() => parseBilibiliSubtitle({ body: [] }), /字幕文件为空/u);
  assert.throws(() => parseBilibiliSubtitle({ status: "pending" }), /返回字段：status/u);
  assert.throws(() => parseBilibiliSubtitle("null"), /返回值：null/u);
  assert.throws(() => parseBilibiliSubtitle("{}"), /返回值：空对象/u);
});

test("Bilibili CDN request matches vCaption's same-origin credentials", async () => {
  const text = await fetchBilibiliSubtitlePage("https://aisubtitle.hdslb.com/test", async (url, options) => {
    assert.equal(url, "https://aisubtitle.hdslb.com/test");
    assert.deepEqual(options, { credentials: "same-origin" });
    return { ok: true, text: async () => '{"body":[]}' };
  });
  assert.equal(text, '{"body":[]}');
});

test("expired Bilibili subtitle URL refreshes the matching track before reading cues", async () => {
  const old = { id: "ai-zh|1", languageCode: "zh", kind: "asr", baseUrl: "//aisubtitle.hdslb.com/expired.json" };
  const calls = [];
  const cues = await readBilibiliSubtitleTrack(old, async (url) => {
    calls.push(url);
    return url.includes("expired") ? '{"code":-403,"message":"expired"}'
      : '{"body":[{"from":1,"to":2,"content":"有效字幕"}]}';
  }, async () => [
    { id: "ai-en|2", languageCode: "en", kind: "asr", baseUrl: "//aisubtitle.hdslb.com/wrong.json" },
    { id: "ai-zh|1", languageCode: "zh", kind: "asr", baseUrl: "//aisubtitle.hdslb.com/fresh.json" }
  ]);
  assert.deepEqual(calls, ["//aisubtitle.hdslb.com/expired.json", "//aisubtitle.hdslb.com/fresh.json"]);
  assert.equal(cues[0].text, "有效字幕");
  assert.equal(old.baseUrl, "//aisubtitle.hdslb.com/fresh.json");
});

test("Bilibili reuses the native player's URL only for the same subtitle file", async () => {
  const track = { id: "ai-zh|1", languageCode: "zh", kind: "asr",
    baseUrl: "//aisubtitle.hdslb.com/bfs/ai_subtitle/prod/123?auth_key=old" };
  const calls = [];
  const cues = await readBilibiliSubtitleTrack(track, async (url) => {
    calls.push(url);
    return url.includes("auth_key=new") ? '{"body":[{"from":2,"to":3,"content":"页面正在播放的字幕"}]}'
      : '{"status":"pending"}';
  }, async () => { throw new Error("No metadata"); }, async () => [
    "https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/other?auth_key=new",
    "https://aisubtitle.hdslb.com/bfs/ai_subtitle/prod/123?auth_key=new"
  ]);
  assert.equal(cues[0].text, "页面正在播放的字幕");
  assert.equal(calls.length, 2);
  assert.ok(calls[1].endsWith("auth_key=new"));
});

function protoVarint(value) {
  const bytes = [];
  do {
    bytes.push((value & 127) | (value > 127 ? 128 : 0));
    value = Math.floor(value / 128);
  } while (value);
  return bytes;
}

function protoBytes(number, value) {
  const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
  return [...protoVarint(number * 8 + 2), ...protoVarint(bytes.length), ...bytes];
}

function modernSubtitlePayload() {
  const track = new Uint8Array([
    ...protoBytes(2, "1001"), ...protoBytes(3, "ai-zh"),
    ...protoBytes(4, "中文 AI"), ...protoBytes(5, "//aisubtitle.hdslb.com/fresh.json")
  ]);
  return new Uint8Array(protoBytes(1, new Uint8Array(protoBytes(3, track)))).buffer;
}

test("Bilibili page inspector follows the vCaptions view → player route", async () => {
  const requested = [];
  const request = async (url, options) => {
    requested.push(url);
    assert.equal(options.credentials, "include");
    return { ok: true, json: async () => url.includes("web-interface/view")
      ? { code: 0, data: { aid: 42, title: "教程", pages: [{ page: 1, cid: 100 }, { page: 2, cid: 200, part: "下集" }] } }
      : { code: 0, data: { subtitle: { subtitles: [{ id: 7, lan: "ai-zh", lan_doc: "中文（自动）", subtitle_url: "//i0.hdslb.com/caption.json" }] } } } };
  };
  const info = await inspectBilibiliPage("https://www.bilibili.com/video/BV1abc123?p=2", request);
  assert.deepEqual(requested, [
    "https://api.bilibili.com/x/web-interface/view?bvid=BV1abc123",
    "https://api.bilibili.com/x/player/wbi/v2?aid=42&cid=200"
  ]);
  assert.equal(info.videoId, "bili:bv1abc123:p2");
  assert.equal(info.title, "教程 · 下集");
  assert.equal(info.tracks[0].baseUrl, "//i0.hdslb.com/caption.json");
  assert.equal(info.tracks[0].kind, "asr");
  assert.equal(info.tracks[0].languageCode, "zh");
});

test("Bilibili player lookup falls back when the WBI route is unavailable", async () => {
  const calls = [];
  const request = async (url) => {
    calls.push(url);
    if (url.includes("web-interface/view")) return { ok: true, json: async () => ({ code: 0, data: { aid: 9, cid: 8, title: "视频" } }) };
    if (url.includes("wbi/v2")) return { ok: false, status: 403 };
    if (url.includes("/x/player/v2")) return { ok: true, json: async () => ({ code: 0, data: { subtitle: { subtitles: [] } } }) };
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(0) };
  };
  const info = await inspectBilibiliPage("https://www.bilibili.com/video/BV1abc123", request);
  assert.equal(info.title, "视频");
  assert.ok(calls.some((url) => /\/x\/player\/v2\?aid=9&cid=8/u.test(url)));
  assert.match(calls.at(-1), /\/x\/v2\/subtitle\/web\/view\?/u);
});

test("Bilibili reads AI subtitle tracks from the current Protobuf endpoint", async () => {
  const calls = [];
  const request = async (url, options) => {
    calls.push(url);
    if (url.includes("web-interface/view")) return { ok: true, json: async () => ({ code: 0, data: { aid: 9, cid: 8, title: "视频" } }) };
    if (url.includes("subtitle/web/view")) {
      assert.equal(options.credentials, "include");
      return { ok: true, arrayBuffer: async () => modernSubtitlePayload() };
    }
    return { ok: true, json: async () => ({ code: 0, data: { subtitle: { subtitles: [] } } }) };
  };
  const info = await inspectBilibiliPage("https://www.bilibili.com/video/BV1abc123", request);
  assert.equal(info.tracks.length, 1);
  assert.equal(info.tracks[0].id, "ai-zh|1001");
  assert.equal(info.tracks[0].name, "中文 AI");
  assert.equal(info.tracks[0].baseUrl, "//aisubtitle.hdslb.com/fresh.json");
  assert.ok(calls.at(-1).includes("oid=8&pid=9"));
});
