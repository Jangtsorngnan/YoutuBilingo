import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../content.js", import.meta.url), "utf8");
const helpers = source.match(/  function escapeHtml\([^]*?(?=\n  \/\/ ---------- 查词流程)/u)?.[0];
assert.ok(helpers, "找不到悬浮窗文本渲染函数");
const renderMarkdown = runInNewContext(`${helpers}\nrenderMarkdown`, {});

test("例句渲染为列表，并保持模型内容转义", () => {
  const html = renderMarkdown("**word** /wɜːd/\n\n**Here:** meaning\n\n**Examples:**\n- 1. First <example>\n- 2. Second & final");
  assert.match(html, /<ul><li>First &lt;example&gt;<\/li><li>Second &amp; final<\/li><\/ul>/u);
  assert.match(html, /<strong>Here:<\/strong>/u);
  assert.ok(!html.includes("<example>"));
  assert.doesNotMatch(source,/\.wh-answer > p:first-child/u);
  assert.ok(source.includes("width: 340px"));
});

test("引用和 small 标签显示成简短说明，包括没有空格的 >", () => {
  const html = renderMarkdown("**Meaning:** funny\n>Causing intense laughter.\n> **Short note**\n\n<small>A brief <img src=x onerror=alert(1)> explanation</small>\n\n<smail>Compatible spelling</smail>");
  assert.match(html, /<blockquote>Causing intense laughter\.<br><strong>Short note<\/strong><\/blockquote>/u);
  assert.match(html, /<small>A brief &lt;img src=x onerror=alert\(1\)&gt; explanation<\/small>/u);
  assert.match(html, /<small>Compatible spelling<\/small>/u);
  assert.ok(!html.includes("&gt;Causing"));
  assert.match(source, /\.wh-answer blockquote, \.wh-answer small \{[^}]*font-size: \.9em/u);
});

test("常用 Markdown 样式和安全链接可用，代码与网页标签保持转义", () => {
  const html = renderMarkdown("## Title\n\n**bold** *italic* ~~removed~~\n\n[link](https://example.com/?a=1&b=2) [unsafe](javascript:alert(1))\n\n`**literal** <small>x</small>`\n\n```js\n<script>alert(1)</script>\n```\n\n---");
  assert.match(html, /<h2>Title<\/h2>/u);
  assert.match(html, /<strong>bold<\/strong> <em>italic<\/em> <del>removed<\/del>/u);
  assert.match(html, /<a href="https:\/\/example\.com\/\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">link<\/a>/u);
  assert.doesNotMatch(html, /href="javascript:/iu);
  assert.match(html, /<code>\*\*literal\*\* &lt;small&gt;x&lt;\/small&gt;<\/code>/u);
  assert.match(html, /<pre><code>&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/code><\/pre>/u);
  assert.ok(html.endsWith("<hr>"));
});

test("small 跨行包裹例句列表时不显示标签，列表整体显示为小字", () => {
  const input = "(4) **Examples:**\n<small>\n1. He kept **asserting** he was innocent.\n2. The report is **asserting** a new rule about taxes.\n</small>\n\nAfter the examples.";
  const html = renderMarkdown(input);
  assert.match(html, /<p>\(4\) <strong>Examples:<\/strong><\/p><div class="wh-small"><ol><li>He kept <strong>asserting<\/strong> he was innocent\.<\/li><li>The report is <strong>asserting<\/strong> a new rule about taxes\.<\/li><\/ol><\/div><p>After the examples\.<\/p>/u);
  assert.doesNotMatch(html, /&lt;\/?small&gt;/iu);
  assert.match(source, /\.wh-answer \.wh-small \{[^}]*font-size: \.9em/u);
});

test("small 块支持分段、引用、列表及流式未闭合内容", () => {
  const complete = renderMarkdown("<small>\nFirst paragraph.\n\n>Brief note\n- One\n- Two\n</small>\nOutside.");
  assert.match(complete, /^<div class="wh-small"><p>First paragraph\.<\/p><blockquote>Brief note<\/blockquote><ul><li>One<\/li><li>Two<\/li><\/ul><\/div><p>Outside\.<\/p>$/u);
  const streaming = renderMarkdown("<small>\n1. First\n2. Still streaming");
  assert.equal(streaming, '<div class="wh-small"><ol><li>First</li><li>Still streaming</li></ol></div>');
  const nested = renderMarkdown("<smail>\nFirst\n<small>\nNested\n</small>\n</smail>");
  assert.equal(nested, '<div class="wh-small"><p>First</p><div class="wh-small"><p>Nested</p></div></div>');
});

test("small 块不放开任意 HTML，代码块内的标签保持原样", () => {
  const html = renderMarkdown("<small>\n1. <img src=x onerror=alert(1)>\n</small>\n\n```html\n<small>not formatting</small>\n```\n\n<small onclick=alert(1)>unsafe</small>");
  assert.match(html, /<div class="wh-small"><ol><li>&lt;img src=x onerror=alert\(1\)&gt;<\/li><\/ol><\/div>/u);
  assert.match(html, /<pre><code>&lt;small&gt;not formatting&lt;\/small&gt;<\/code><\/pre>/u);
  assert.doesNotMatch(html, /<small onclick=/iu);
});
