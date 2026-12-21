import test from "node:test";
import assert from "node:assert/strict";
import { parseManualResponse, parseManualResponses, identifyManualResponse, manualBatchMarker, remainingManualPositions, rememberManualBatch } from "../shared/manual-batches.js";
import { buildPrompt, parseBatchTranslation } from "../shared/translator.js";
import {normalizeSettings} from "../shared/settings.js";

test("manual pending positions distinguish completed empty text from absent entries", () => {
  const cues = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(remainingManualPositions(cues, [0, 1, 2], { 1: "", 3: "已有译文" }), [1]);
});

test("manual marker identifies a pasted batch even when a different batch is selected", () => {
  const cues = Array.from({ length: 480 }, (_, index) => ({ id: index + 1, text: `line ${index + 1}` }));
  const batches = Array.from({ length: 4 }, (_, index) =>
    Array.from({ length: 120 }, (_, offset) => index * 120 + offset));
  const batch = batches[3];
  const marker = manualBatchMarker("translation:video-one", cues, batch, 3, 4);
  const output = `批次标识: ${marker}\n114: 修订一\n120: 修订二`;
  const matched = identifyManualResponse(output, "translation:video-one", cues, batches);
  assert.equal(matched.batchIndex, 3);
  const result = parseBatchTranslation(cues, matched.batch, output);
  assert.equal(result.mapped.get(474), "修订一");
  assert.equal(result.mapped.get(480), "修订二");
  assert.throws(() => identifyManualResponse("114: 修订一", "translation:video-one", cues, batches), /缺少批次标识/u);
  assert.throws(() => identifyManualResponse(output, "translation:another-video", cues, batches), /不符/u);
});

test("manual retry keeps its original local numbers", () => {
  const cues = Array.from({ length: 120 }, (_, index) => ({ id: index + 361, text: `line ${index + 361}` }));
  const batch = cues.map((_, index) => index);
  const retry = [batch[113], batch[119]];
  const lineNumbers = retry.map((position) => batch.indexOf(position) + 1);
  const prompt = buildPrompt(cues, retry, normalizeSettings(), "English", lineNumbers);
  assert.match(prompt, /共2条，沿用原编号/u);
  assert.doesNotMatch(prompt,/114、120/u);
  assert.match(prompt, /\[114\]line 474\n\[120\]line 480/u);
  const result = parseBatchTranslation(cues, batch, "114: 修订一\n120: 修订二");
  assert.deepEqual([...result.mapped.keys()], [474, 480]);
});


test("a numbered empty repair-format entry counts as completed while absent numbers stay missing", () => {
  const cues = Array.from({ length: 100 }, (_, index) => ({ id: index + 1, text: index === 54 ? ">>" : `Line ${index + 1}` }));
  const batches = [cues.map((_, index) => index)];
  const marker = manualBatchMarker("video", cues, batches[0], 0, 1);
  const reply = `批次标识: ${marker}\n` + cues.map(cue => `${cue.id}: ${cue.id === 55 ? "" : "译文 "}///`).join("\n");
  const result = parseManualResponse(reply, "video", cues, batches);
  assert.equal(result.mapped.size, 100);
  assert.equal(result.mapped.get(55), "");
  assert.deepEqual(result.missingPositions, []);
  const translations = Object.fromEntries(result.mapped);
  assert.deepEqual(remainingManualPositions(cues, batches[0], translations), []);
  delete translations[55];
  assert.deepEqual(remainingManualPositions(cues, batches[0], translations), [54]);
  const omitted = parseManualResponse(reply.replace("55: ///\n", ""), "video", cues, batches);
  assert.deepEqual(omitted.missingPositions, [54]);
});

test("multiple batch headers import together even when a web reply joins them on one line", () => {
  const cues = Array.from({ length: 4 }, (_, index) => ({ id: index + 1, text: `line ${index + 1}` }));
  const batches = [[0, 1], [2, 3]];
  const a = manualBatchMarker("video", cues, batches[0], 0, 2);
  const b = manualBatchMarker("video", cues, batches[1], 1, 2);
  const output = `第 1 批 **批次标识: ${a}** 1: 译一 ///\n2: 译二 /// 第 2 批 **批次标识: ${b}** 1: 译三 ///\n2: 译四 ///`;
  const result = parseManualResponses(output, "video", cues, batches);
  assert.deepEqual([...result.mapped], [[1, "译一"], [2, "译二"], [3, "译三"], [4, "译四"]]);
  assert.deepEqual(result.batchIndices, [0, 1]);
  const bare=`${a}\n1: 译一 ///\n2: 译二 ///\n\n**${b}**\n1: 译三 ///\n2: 译四 ///`;
  assert.deepEqual([...parseManualResponses(bare,"video",cues,batches).mapped],[...result.mapped]);
  const article=`${a}\n译文：\n[1]译一[2]译二\n\n${b}\n译文：\n[1]译三[2]译四`;
  assert.deepEqual([...parseManualResponses(article,"video",cues,batches).mapped],[...result.mapped]);
  assert.deepEqual([...parseManualResponse(`${a}\n译文：\n[1]译一[2]译二`,"video",cues,batches).mapped],[[1,"译一"],[2,"译二"]]);
  assert.throws(()=>parseManualResponses(bare.replace(b,'VCT-deadbeef-B2of2'),"video",cues,batches),/不符/u);
  assert.throws(() => parseManualResponses(output.replace(b, "VCT-deadbeef-B2of2"), "video", cues, batches), /不符/u);
});


test("copied batches still align to their original IDs after a custom cue is inserted",()=>{
  const source=[{id:1,text:"First"},{id:2,text:"Second"}],registry={};
  const marker=rememberManualBatch(registry,"video",source,[0,1],0,1,source);
  const working=[source[0],{id:3,text:"Custom"},source[1]];
  const parsed=parseManualResponses(`批次标识: ${marker}\n1: 第一\n2: 第二`,"video",working,[[0,1,2]],registry,source);
  assert.deepEqual([...parsed.mapped],[[1,"第一"],[2,"第二"]]);
  assert.equal(parsed.mapped.has(3),false);
});

test("multi-batch coverage includes earlier omissions and recognizes later supplements", () => {
  const cues = Array.from({ length: 7 }, (_, i) => ({ id: 30 + i * 11, text: `Original cue ${i}` }));
  const batches = [[0, 1, 2], [3, 4], [5, 6]];
  const [a, b, c] = batches.map((batch, i) => manualBatchMarker("travel", cues, batch, i, batches.length));
  const opening = `${a}\n译文：\n[1]先买两张车票。\n[3]然后去站台。\n`;
  const closing = `${c}\n译文：\n[1]门马上要关了。\n[2]谢谢大家。`;
  const markerOnly = parseManualResponses(opening + b + "\n" + closing, "travel", cues, batches);
  assert.deepEqual(markerOnly.missingPositions, [1, 3, 4]);
  assert.equal(markerOnly.batchCount, 2);
  assert.deepEqual(markerOnly.batchIndices, [0, 1, 2]);
  assert.equal(markerOnly.mapped.has(cues[1].id), false);
  const supplemented = parseManualResponses(opening + `${b}\n译文：\n[1]列车晚点。\n[2]我们等一会。\n` +
    closing + `\n${a}\n译文：\n[2]看一下出发时间。`, "travel", cues, batches);
  assert.deepEqual(supplemented.missingPositions, []);
  assert.equal(supplemented.mapped.get(cues[1].id), "看一下出发时间");
  assert.equal(supplemented.mapped.size, 7);
});
