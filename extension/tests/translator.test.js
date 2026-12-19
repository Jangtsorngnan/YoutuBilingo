import {TASK_RULES} from "../shared/workflow.js";
import test from "node:test";
import assert from "node:assert/strict";
import {normalizeSettings as normalizeAllSettings} from "../shared/settings.js";
import { buildPrompt, buildMultiBatchPrompt, parseBatchTranslation, planTranslationBatches, requestTranslation, translateCues } from "../shared/translator.js";
import {manualBatchMarker,parseManualResponse} from '../shared/manual-batches.js';
import {normalizeManualReply,splitTranslationReferences} from '../shared/subtitle-notes.js';

const cues = Array.from({ length: 205 }, (_, index) => ({
  id: index + 1, start: index, end: index + 1, text: `Line ${index + 1}`
}));

test('178-cue AI reply formats share API streaming and manual import without resubmitting full replies',async()=>{
 const source=Array.from({length:178},(_,i)=>({id:i+301,start:i,end:i+1,text:`English ${i+1}.`}));
 const positions=source.map((_,i)=>i),marker=manualBatchMarker('formats',source,positions,0,1);
 const entries=source.map((_,i)=>`[${i+1}]译文${i+1}`),body=entries.join('');
 const formats=[
  `译文：\n${body}`,`**译文：**\n${body}`,`**译文**：\n${body}`,
  `### 译文\n${body}`,`【译文】\n${body}`,`Translation:\n${body}`,
  `好的，以下为结果：\n译文：\n${body}`,`好的，以下为结果：\n${body}`,
  body,`译文：\n说明：已按编号翻译。\n${body}`,
  `译文：\n${entries.slice(0,89).join('')}\n译文：\n${entries.slice(89).join('')}`,
  `译文：\n${[...entries].reverse().join('\n')}`,
  `译文：\n${source.map((_,i)=>`${i+1}:译文${i+1}`).join('\n')}`,
  '```text\n译文：\n'+body.replace(/\[(\d+)\]/gu,'[[$1]]')+'\n```',
  entries.map(entry=>`**${entry}**`).join('\n'),
  body.replace(/\[(\d+)\]/gu,'**[$1]**'),
  '[1-2]合写译文'+entries.slice(2).join('')+'\n备注：\n[1-2]「English」英语\n[35][57][62]「line」字幕'
 ];
 for(const [index,format] of formats.entries()){
  const output=`${marker}\n${format}\nNotes: None\n翻译参考:\nEnglish => 英语`;
  let calls=0,updates=0;
  const result=await translateCues({cues:source,settings:normalizeSettings({batchSize:200,apiKey:"mock-only",model:"mock-model"}),
   request:(prompt,settings,signal,callbacks)=>requestTranslation(prompt,settings,signal,{...callbacks,fetchImpl:async()=>{
    calls++;
    const chunks=[output.slice(0,45),output.slice(45,620),output.slice(620)];
    const stream=new ReadableStream({start(controller){
     for(const content of chunks)controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({choices:[{delta:{content}}]})}\n\n`));
     controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));controller.close();
    }});
    return new Response(stream,{headers:{'content-type':'text/event-stream'}});
   }}),onUpdate:()=>{updates++;}});
  assert.equal(calls,1,`format ${index} repeated request`);assert.ok(updates);assert.deepEqual(result.failed,[]);
  assert.equal(Object.keys(result.translations).length,178,`format ${index}`);
  const split=splitTranslationReferences(normalizeManualReply(output));
  const manual=parseManualResponse(split.body,'formats',source,[positions]);
  assert.deepEqual(Object.fromEntries(manual.mapped),result.translations,`format ${index} manual/API differ`);
  assert.equal(result.translations[301],format.startsWith('[1-2]')?'合写译文':'译文1');assert.equal(result.translations[478],'译文178');
  if(format.startsWith('[1-2]')){
   assert.equal(result.translations[302],'');assert.equal(result.translationRanges[301],302);
   assert.equal(manual.notes.get(301),'「English」英语');assert.equal(manual.notes.get(302),'「English」英语');
   for(const id of [335,357,362])assert.equal(manual.notes.get(id),'「line」字幕');
  }
  assert.match(result.translationReferences,/English => 英语/u);
 }
 let calls=0,ended;
 const repeated=await translateCues({cues:source.slice(0,1),settings:normalizeSettings({batchSize:200,apiKey:"mock-only",model:"mock-model"}),
  request:async()=>{calls++;return '译文：\n[1]第一种[1]改后的完整译文';},onBatchEnd:batch=>{ended=batch;}});
 assert.equal(calls,1);assert.equal(repeated.translations[301],'改后的完整译文');assert.match(ended.output,/第一种/u);
});

test("API shares webpage completeness rules and does not retry skipped original repairs",async()=>{
 const source=Array.from({length:100},(_,i)=>({id:i+1,text:`English line ${i+1}`}));
 const output='原文：'+source.map(c=>`[${c.id}]${c.id===17?'这条不是英文':c.id===18?'':c.text}`).join('')+
  '\n译文：'+source.map(c=>`[${c.id}]译文${c.id}`).join('')+'\n备注：无';
 let calls=0;
 const result=await translateCues({cues:source,settings:normalizeSettings({batchSize:100,workflowPrompts:{}}),
  request:async()=>{calls++;return output;}});
 assert.equal(calls,1);assert.equal(Object.keys(result.translations).length,100);
 assert.deepEqual(result.failed,[]);assert.equal(result.corrections[17],undefined);assert.equal(result.corrections[18],undefined);
});

test("default batch size is 100 and is configurable", () => {
  assert.equal(normalizeSettings().batchSize, 100);
  assert.equal(normalizeSettings().overlayEnabled, true);
  assert.equal(normalizeSettings().bilibiliOverlayEnabled, false);
  assert.equal(normalizeSettings({ overlayEnabled: false }).overlayEnabled, false);
  assert.equal(normalizeSettings({ bilibiliOverlayEnabled: true }).bilibiliOverlayEnabled, true);
  assert.equal(normalizeSettings({ batchSize: 80 }).batchSize, 80);
  assert.equal(normalizeSettings({ batchSize: 120 }).batchSize, 120);
  assert.equal(normalizeSettings({ batchSize: 999 }).batchSize, 999);
});

test("API excludes bracket-only cues and cleans inline notes and context without changing ids or times", async () => {
  const sample = ["[Music]", "Hello [applause]", "【掌声】", "World [music]", "[bleep]"].map((text, i) => ({ id: i + 10, start: i, end: i + 1, text }));
  const snapshot = JSON.stringify(sample);
  const prompts = [];
  const result = await translateCues({ cues: sample, existing: { 10: "旧音乐" },
    settings: normalizeSettings({ hideBracketNotes: true, maskCensored: true }),
    request: async prompt => {
      prompts.push(prompt);
      const core = prompt.split("原文：")[1].split("下文参考：")[0];
      return [...core.matchAll(/\[(\d+)\]/gu)].map(match => `${match[1]}: 译文${match[1]}`).join("\n");
    } });
  assert.equal(prompts.length, 1);
  assert.doesNotMatch(prompts[0], /music|applause|掌声|bleep/iu);
  assert.match(prompts[0], /\[1\]Hello\n\[2\]World\n\[3\]\*\*\*/u);
  assert.equal(result.translations[10], "旧音乐");
  assert.equal(result.translations[11], "译文1");
  assert.equal(result.translations[13], "译文2");
  assert.equal(result.translations[14], "译文3");
  assert.equal(result.translations[12], undefined);
  assert.equal(JSON.stringify(sample), snapshot);
  const context = buildPrompt(sample, [1], normalizeSettings({ hideBracketNotes: true, contextAfter: 2 }));
  assert.doesNotMatch(context, /music|applause|掌声/iu);
  assert.doesNotMatch(context, /上文参考：/u);
  assert.match(context, /下文参考：World/u);
});


test("translation prompt includes context but numbers only core lines", () => {
  const settings = normalizeSettings({ batchSize: 100 });
  const prompt = buildPrompt(cues, [10, 11], settings, "English");
  assert.match(prompt, /上文参考：Line 9 Line 10/);
  assert.match(prompt, /原文：\n\[1\]Line 11\n\[2\]Line 12/);
  assert.match(prompt, /下文参考：Line 13/);
});

test("translation Prompt uses the active version's repaired source without mutating stored cues", () => {
  const sample = [{ id: 1, text: "I want to sea it." }, { id: 2, text: "Later." }];
  const settings = normalizeSettings({ sourceCorrections: { 1: "I want to see it." }, translationReferences: "see it => 看看它" });
  const prompt = buildPrompt(sample, [0], settings, "English");
  assert.match(prompt, /\[1\]I want to see it\./u);
  assert.match(prompt, /see it => 看看它/u);
  assert.equal(sample[0].text, "I want to sea it.");
});

test("multi-batch copy keeps the user's template once and scopes references to their source batch", () => {
  const template = "我的翻译风格。编号 {batch_range}，共 {batch_count} 条。\n";
  const settings = normalizeSettings({ workflowPrompts:{translation:template}, translationReferences: "Line 1 => 第一行\nLine 3 => 第三行" });
  const output = buildMultiBatchPrompt(cues, [
    {positions:[0,1],marker:"VCT-11111111-B1of2",batchIndex:0,batchTotal:2},
    {positions:[2,3],marker:"VCT-22222222-B2of2",batchIndex:1,batchTotal:2}
  ], settings, "English");
  assert.equal((output.match(/我的翻译风格/gu) || []).length, 1);
  const first = output.split("VCT-11111111-B1of2")[1].split("VCT-22222222-B2of2")[0];
  const second = output.split("VCT-22222222-B2of2")[1];
  assert.match(first, /\[1\]Line 1\n\[2\]Line 2/u);
  assert.match(second, /\[1\]Line 3\n\[2\]Line 4/u);
  assert.match(output,/已有术语[^]*Line 1 => 第一行[^]*Line 3 => 第三行/u);
  assert.equal(settings.workflowPrompts.translation, template);
});


test("205 cues are submitted as 100, 100, 5", async () => {
  const sizes = [];
  const result = await translateCues({
    cues,
    settings: normalizeSettings(),
    request: async (prompt) => {
      const numbered = [...prompt.matchAll(/\[\d+\]Line \d+/gu)];
      sizes.push(numbered.length);
      return numbered.map((_, index) => `${index + 1}: 译文 ${index + 1}`).join("\n");
    }
  });
  assert.deepEqual(sizes, [100, 100, 5]);
  assert.equal(Object.keys(result.translations).length, 205);
  assert.deepEqual(result.failed, []);
});

test("API saves footer references and supplies them to later batches", async () => {
  const sample = Array.from({ length: 11 }, (_, index) => ({ id: index + 1, text: index ? `Line ${index + 1} mention the meme` : "The meme begins" }));
  const prompts = [], updates = [];
  const result = await translateCues({ cues: sample, settings: normalizeSettings({ batchSize: 10 }),
    request: async prompt => {
      prompts.push(prompt);
      const count = prompts.length === 1 ? 10 : 1;
      return Array.from({ length: count }, (_, index) => `${index + 1}: 译文${index + 1}`).join("\n")
        + (prompts.length === 1 ? "\n翻译参考:\nmeme => 迷因" : "\n翻译参考:\n无");
    },
    onUpdate: async progress => updates.push(progress.translationReferences)
  });
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /已有术语[^]*meme => 迷因/u);
  assert.equal(result.translationReferences, "meme => 迷因");
  assert.equal(updates[0], "meme => 迷因");
  assert.equal(Object.keys(result.translations).length, 11);
});

test("malformed API reference footer does not discard valid numbered translations", async () => {
  const diagnostics = [];
  const result = await translateCues({ cues: [{ id: 1, text: "Hello" }], settings: normalizeSettings(),
    request: async () => "1: 你好\n翻译参考:\n缺少箭头",
    onBatchDiagnostic: event => diagnostics.push(event)
  });
  assert.equal(result.translations[1], "你好");
  assert.equal(result.translationReferences, "缺少箭头");
  assert.deepEqual(result.unrecognizedReferences,["缺少箭头"]);
  assert.ok(diagnostics.some(event => event.type === "reference-error"));
});

test("manual batches use the API batch planner and map local numbers to source cues", () => {
  const batches = planTranslationBatches(cues, undefined, 100);
  assert.deepEqual(batches.map((batch) => batch.length), [100, 100, 5]);
  const retry = parseBatchTranslation(cues, [100, 101, 204], "1: 第一条\n3: 第三条");
  assert.equal(retry.mapped.get(101), "第一条");
  assert.equal(retry.mapped.get(205), "第三条");
  assert.deepEqual(retry.missingPositions, [101]);
  assert.match(buildPrompt(cues, retry.missingPositions, normalizeSettings(), "English"), /原文：\n\[1\]Line 102/);
});

test("batch reply can repair English without breaking translation-only replies", () => {
  const sample = [
    { id: 11, text: "I want to sea it." },
    { id: 12, text: "That looks fine." },
    { id: 13, text: "More text." }
  ];
  const result = parseBatchTranslation(sample, [0, 1, 2],
    "1: 我想看看。 /// I want to see it.\n2: 看起来不错。 ///\n3: 更多文字。");
  assert.deepEqual([...result.mapped], [[11, "我想看看。"], [12, "看起来不错。"], [13, "更多文字。"]]);
  assert.deepEqual([...result.corrections], [[11, "I want to see it."]]);
  assert.deepEqual(result.missingPositions, []);
});

test("invalid correction does not replace source, and empty translation remains missing", () => {
  const sample = [{ id: 5, text: "Good morning." }, { id: 6, text: "Hello." }];
  const result = parseBatchTranslation(sample, [0, 1], "1: 早上好。 /// 这不是英文\n2: /// Hello.");
  assert.equal(result.mapped.get(5), "早上好。");
  assert.equal(result.corrections.size, 0);
  assert.deepEqual(result.rejectedCorrections, [5]);
  assert.deepEqual(result.missingPositions, [1]);
});

test("source-analysis repairs keep the original script for Chinese and English tracks", () => {
  const sample = [{ id: 1, text: "这个术雨很重要" }, { id: 2, text: "The term is importent" }];
  const result = parseBatchTranslation(sample, [0, 1], "1: /// 这个术语很重要 ///\n2: /// The term is important ///", { allowEmpty: true });
  assert.equal(result.corrections.get(1), "这个术语很重要");
  assert.equal(result.corrections.get(2), "The term is important");
  assert.equal(result.mapped.size, 0);
  assert.deepEqual(result.missingPositions, [0, 1]);
  const wrong = parseBatchTranslation(sample, [1], "1: /// 这个术语很重要 ///", { allowEmpty: true });
  assert.deepEqual(wrong.rejectedCorrections, [2]);
});

test("API translation uses saved repairs but cannot change source from its reply", async () => {
  const sample = [{ id: 1, text: "I want to sea it." }, { id: 2, text: "Later." }];
  const prompts = [];
  const result = await translateCues({
    cues: sample,
    existingCorrections: { 1: "I want to see it." },
    settings: normalizeSettings({ batchSize: 1, contextBefore: 1 }),
    request: async (prompt) => {
      prompts.push(prompt);
      return prompts.length === 1 ? "1: 我想看看。 /// I want to sight it." : "1: 稍后。 ///";
    }
  });
  assert.equal(result.corrections[1], "I want to see it.");
  assert.match(prompts[0], /原文：\n\[1\]I want to see it\./);
  assert.match(prompts[1], /上文参考：I want to see it\./);
  const cleared = parseBatchTranslation(sample, [0], "1: 我想看看。 /// I want to sea it.");
  assert.equal(cleared.corrections.get(1), null);
});

test("missing lines are retried in smaller batches without shifting ids", async () => {
  const few = cues.slice(0, 4);
  let calls = 0;
  const result = await translateCues({
    cues: few,
    settings: normalizeSettings(),
    request: async () => {
      calls += 1;
      return calls === 1 ? "1: 一\n3: 三" : "1: 二\n2: 四";
    }
  });
  assert.equal(result.translations[1], "一");
  assert.equal(result.translations[2], "二");
  assert.equal(result.translations[3], "三");
  assert.equal(result.translations[4], "四");
  assert.deepEqual(result.failed, []);
});

test("authentication errors stop further API attempts", async () => {
  let calls = 0;
  await assert.rejects(translateCues({
    cues: cues.slice(0, 3),
    settings: normalizeSettings(),
    request: async () => {
      calls += 1;
      const error = new Error("API 请求失败 (401)");
      error.status = 401;
      throw error;
    }
  }), /401/);
  assert.equal(calls, 1);
});

test("streaming response exposes content and optional reasoning as it arrives", async () => {
  const events = [
    'data: {"choices":[{"delta":{"reasoning_content":"先看原文"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"1: 你好"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"世界"}}]}\n\n',
    "data: [DONE]\n\n"
  ].join("");
  const encoded = new TextEncoder().encode(events);
  const chunks = [encoded.slice(0, 21), encoded.slice(21, 70), encoded.slice(70)];
  const received = [];
  let canceled=false;
  const result = await requestTranslation("translate", normalizeSettings({ apiKey: "test" }), undefined, {
    fetchImpl: async (_url, options) => {
      assert.equal(JSON.parse(options.body).stream, true);
      return {
        ok: true,
        headers: { get: () => "text/event-stream; charset=utf-8" },
        body: new ReadableStream({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(chunk);
          },cancel(){canceled=true;}
        })
      };
    },
    onChunk: (chunk) => received.push(chunk)
  });
  assert.equal(result, "1: 你好世界");
  assert.equal(canceled,true);
  assert.deepEqual(received, [
    { contentDelta: "", reasoningDelta: "先看原文" },
    { contentDelta: "1: 你好", reasoningDelta: "" },
    { contentDelta: "世界", reasoningDelta: "" }
  ]);
  const finished=await requestTranslation('translate',normalizeSettings({apiKey:'test'}),undefined,{
    fetchImpl:async()=>new Response(new ReadableStream({start(controller){
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"[1]完成"},"finish_reason":"stop"}]}\n\n'));
    }}),{headers:{'content-type':'text/event-stream'}})
  });
  assert.equal(finished,'[1]完成');
});

test("API without streaming support falls back to a complete response", async () => {
  const sent = [];
  const received = [];
  const result = await requestTranslation("translate", normalizeSettings({ apiKey: "test" }), undefined, {
    fetchImpl: async (_url, options) => {
      sent.push(JSON.parse(options.body).stream);
      return sent.length === 1
        ? { ok: false, status: 400, text: async () => "stream unsupported" }
        : { ok: true, headers: { get: () => "application/json" }, json: async () => ({
          choices: [{ message: { content: "1: 你好", reasoning_content: "思考完毕" } }]
        }) };
    },
    onChunk: (chunk) => received.push(chunk)
  });
  assert.deepEqual(sent, [true, false]);
  assert.equal(result, "1: 你好");
  assert.deepEqual(received, [{ contentDelta: "1: 你好", reasoningDelta: "思考完毕" }]);
});

test("batch callbacks include retry requests under their original batch number", async () => {
  const events = [];
  let calls = 0;
  await translateCues({
    cues: cues.slice(0, 2),
    settings: normalizeSettings(),
    onBatchStart: (batch) => events.push(["start", batch.batchNumber, batch.depth, batch.count]),
    onBatchChunk: (chunk) => events.push(["chunk", chunk.batchNumber, chunk.contentDelta]),
    onBatchEnd: (batch) => events.push(["end", batch.batchNumber, batch.depth, batch.missingCount]),
    request: async (_prompt, _settings, _signal, { onChunk }) => {
      calls += 1;
      onChunk({ contentDelta: `reply ${calls}`, reasoningDelta: "" });
      return calls === 1 ? "1: 第一条" : "1: 第二条";
    }
  });
  assert.deepEqual(events, [
    ["start", 1, 0, 2], ["chunk", 1, "reply 1"], ["end", 1, 0, 1],
    ["start", 1, 1, 1], ["chunk", 1, "reply 2"], ["end", 1, 1, 0]
  ]);
});


test("API jobs use profile batching and prompt while public manual prompts remain shared", async () => {
  const settings = normalizeSettings({ batchSize: 100, workflowPrompts:{translation:"Public translation"},
    apiProfiles: [{ id: "one", name: "API", apiBaseUrl: "https://example.com", apiKey: "fake", model: "model",
      independentTranslation: true, independentPrompt: true,
      translationSettings: { batchSize: 10, workflowTranslation: "Private {batch_count}" } }], activeApiProfileId: "one" });
  const prompts = [];
  const result = await translateCues({ cues: cues.slice(0, 21), settings, request: async (prompt, effective) => {
    prompts.push(prompt);
    assert.equal(effective.batchSize, 10);
    return [...prompt.matchAll(/\[(\d+)\]Line /gu)].map(match => `${match[1]}: 译文`).join("\n");
  } });
  assert.equal(prompts.length, 3);
  assert.match(prompts[0], /Private 10/u);
  assert.match(prompts[2], /Private 1/u);
  assert.equal(Object.keys(result.translations).length, 21);
  assert.match(buildPrompt(cues, [0], settings), /Public translation/u);
  assert.equal(settings.batchSize, 100);
});

function normalizeSettings(input={}){return normalizeAllSettings({processingTasks:{translation:true,notes:false},...input});}

