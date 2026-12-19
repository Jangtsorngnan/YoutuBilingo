// 句子上下文算法测试：断句规则、缩写/小数保护、前后文截取、超长截断。
import { test } from "node:test";
import assert from "node:assert/strict";
import { extractSentenceContext, isSentenceEndAt, hashLookup } from "../shared/sentence-context.js";

const positionOf = (text, word) => {
  const from = text.indexOf(word);
  return { from, to: from + word.length };
};

test("逗号不参与截断：选中 yyy 得到整句", () => {
  const text = "xxx,xxxx xxxx yyy xxxx";
  const { from, to } = positionOf(text, "yyy");
  const result = extractSentenceContext(text, from, to);
  assert.equal(result.sentence, "xxx,xxxx xxxx yyy xxxx");
  assert.equal(result.before, "");
  assert.equal(result.after, "");
});

test("排版换行连接同一句，空行和段落边界仍然截断", () => {
  const text = "First sentence.\nSecond yyy here.";
  const { from, to } = positionOf(text, "yyy");
  const result = extractSentenceContext(text, from, to);
  assert.equal(result.sentence, "Second yyy here.");
  assert.equal(result.before, "First sentence.");
  for(const separator of ['\n','\r\n','\u2028']){
    const source=`This is the${separator}full yyy sentence.`;
    const {from,to}=positionOf(source,'yyy');
    assert.equal(extractSentenceContext(source,from,to).sentence,'This is the full yyy sentence.');
  }
  for(const separator of ['\n\n','\r\n\r\n','\u2029']){
    const source=`First line${separator}Second yyy here${separator}Third line`;
    const {from,to}=positionOf(source,'yyy');
    assert.equal(extractSentenceContext(source,from,to).sentence,'Second yyy here');
  }
});

test('书籍折行跨越缩写、单词和中日文时保持完整句子',()=>{
  const source='Results are emerging. That’\ns not the impression you would get from the thousands of websites and\npopular books that claim to give advice on English grammar. They repeat defin-\nitions.';
  const {from,to}=positionOf(source,'impression');
  const result=extractSentenceContext(source,from,to);
  assert.equal(result.sentence,'That’s not the impression you would get from the thousands of websites and popular books that claim to give advice on English grammar.');
  assert.equal(result.before,'Results are emerging.');
  assert.equal(result.after,'They repeat definitions.');
  const japanese='これは長い\n文章です。次の文。';
  const jp=positionOf(japanese,'文章');
  assert.equal(extractSentenceContext(japanese,jp.from,jp.to).sentence,'これは長い文章です。');
});

test("中文句号与感叹号参与截断", () => {
  const text = "第一句。第二句！第三句 yyy 结束";
  const { from, to } = positionOf(text, "yyy");
  const result = extractSentenceContext(text, from, to);
  assert.equal(result.sentence, "第三句 yyy 结束");
  assert.equal(result.before, "第二句！");
  assert.equal(result.after, "");
});

test("分号参与截断：全角与半角", () => {
  assert.equal(extractSentenceContext("a；yyy b", ...Object.values(positionOf("a；yyy b", "yyy"))).sentence, "yyy b");
  assert.equal(extractSentenceContext("a; yyy b", ...Object.values(positionOf("a; yyy b", "yyy"))).sentence, "yyy b");
});

test("破折号参与截断：—— 与 —", () => {
  const text = "前言——yyy 结尾";
  const { from, to } = positionOf(text, "yyy");
  const result = extractSentenceContext(text, from, to);
  assert.equal(result.sentence, "yyy 结尾");
  assert.equal(result.before, "前言");
});

test("省略号参与截断", () => {
  const text = "before…yyy after";
  const { from, to } = positionOf(text, "yyy");
  assert.equal(extractSentenceContext(text, from, to).sentence, "yyy after");
});

test("英文缩写 Mr. / Dr. 不误判为句尾", () => {
  const text = "Mr. Smith said yyy is here. Next sentence.";
  const { from, to } = positionOf(text, "yyy");
  const result = extractSentenceContext(text, from, to);
  assert.equal(result.sentence, "Mr. Smith said yyy is here.");
  assert.equal(result.before, "");
  assert.equal(result.after, "Next sentence.");
});

test("e.g. 与 U.S. 中的句点不截断", () => {
  const text = "Tools like e.g. U.S. cars yyy are nice.";
  const { from, to } = positionOf(text, "yyy");
  assert.equal(extractSentenceContext(text, from, to).sentence, "Tools like e.g. U.S. cars yyy are nice.");
});

test("小数 3.5 中的句点不截断", () => {
  const text = "Version 3.5 adds yyy support.";
  const { from, to } = positionOf(text, "yyy");
  assert.equal(extractSentenceContext(text, from, to).sentence, "Version 3.5 adds yyy support.");
});

test("句尾句点后接大写字母视为句子结束", () => {
  const text = "Done. Next yyy begins.";
  const { from, to } = positionOf(text, "yyy");
  const result = extractSentenceContext(text, from, to);
  assert.equal(result.sentence, "Next yyy begins.");
  assert.equal(result.before, "Done.");
});

test("前后文截取与长度限制", () => {
  const text = "前一句。中间句包含 yyy 单词。后一句。";
  const { from, to } = positionOf(text, "yyy");
  const result = extractSentenceContext(text, from, to, { maxContextChars: 2 });
  assert.equal(result.sentence, "中间句包含 yyy 单词。");
  assert.ok(result.before.length <= 2 + 4);
  assert.equal(result.after, "后一句。".slice(0, 2).replace(/[\s\u2026]+$/u, ""));
});

test("includeBeforeAfter=false 时前后文为空", () => {
  const text = "前一句。中间句包含 yyy 单词。后一句。";
  const { from, to } = positionOf(text, "yyy");
  const result = extractSentenceContext(text, from, to, { includeBeforeAfter: false });
  assert.equal(result.before, "");
  assert.equal(result.after, "");
});

test("超长句子按选中词为中心截断并加省略号", () => {
  const text = "A".repeat(100) + " yyy " + "B".repeat(100);
  const { from, to } = positionOf(text, "yyy");
  const result = extractSentenceContext(text, from, to, { maxSentenceChars: 50 });
  assert.ok(result.sentence.length <= 50 + 2);
  assert.ok(result.sentence.includes("yyy"));
  assert.match(result.sentence, /^…|…$/u);
});

test("空文本窗口时返回占位句子", () => {
  const result = extractSentenceContext("", 0, 0);
  assert.ok(result.sentence.length > 0);
});

test("isSentenceEndAt 基础判定", () => {
  assert.equal(isSentenceEndAt("a。b", 1), true);
  assert.equal(isSentenceEndAt("a,b", 1), false);
  assert.equal(isSentenceEndAt("a\nb", 1), false);
  assert.equal(isSentenceEndAt("a\n\nb", 1), true);
  assert.equal(isSentenceEndAt("3.5", 1), false);
  assert.equal(isSentenceEndAt("Mr. Smith", 2), false);
});

test("hashLookup 确定且区分输入", () => {
  const a = hashLookup("yyy", "sentence", "prompt", "model");
  const b = hashLookup("yyy", "sentence", "prompt", "model");
  const c = hashLookup("yyy", "sentence2", "prompt", "model");
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.notEqual(hashLookup("yyy", "sentence", "词：yyy；背景：A", "main:p1"),
    hashLookup("yyy", "sentence", "词：yyy；背景：B", "main:p1"));
  assert.notEqual(hashLookup("yyy", "sentence", "prompt", "main:p1:model-A"),
    hashLookup("yyy", "sentence", "prompt", "main:p1:model-B"));
});

test("长句中连续空白不会让截取窗口错过选中词", () => {
  const text = `${"a  ".repeat(60)}target ${"b ".repeat(60)}. Next sentence.`;
  const from = text.indexOf("target");
  const result = extractSentenceContext(text, from, from + 6, { maxSentenceChars: 60 });
  assert.ok(result.sentence.includes("target"));
  assert.ok(result.sentence.length <= 62);
});
