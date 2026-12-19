import test from "node:test";
import assert from "node:assert/strict";
import {parseTranslationResponse} from "../shared/workflow-parser.js";
import {selectWorkflowTasks} from "../shared/workflow.js";

function run(text){
  const cues=["Why is he handsree?","in a canopi, he","deate the science.","in a canopi, he"].map((text,id)=>({id,text}));
  const result=parseTranslationResponse(cues,[0,1,2],"译文：\n[1-3]测试\n修复："+text);
  return selectWorkflowTasks(result,{translation:true,wordFix:true},cues);
}
test("inline unnumbered repairs use only this batch and preserve punctuation",()=>{
  const r=run("canopi→canopy；handsree→hands-free；deate→debate。");
  assert.equal(r.mapped.size,3);
  assert.deepEqual([...r.corrections.values()],["in a canopy, he","Why is he hands-free?","debate the science."]);
});
test("ambiguous, malformed and out of range repairs do not block other edits",()=>{
  const r=run("he => she;没有箭头;[99]test -> ok;[2]canopi -> canopy;the => that");
  assert.equal(r.mapped.size,3);
  assert.equal(r.corrections.size,2);
  assert.equal(r.unmatchedRepairs.length,3);
});
