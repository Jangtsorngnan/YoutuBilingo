import test from "node:test";
import assert from "node:assert/strict";
import { copyText } from "../shared/clipboard.js";

function clipboardDocument(copyResult) {
  const state = { selected: false, removed: false };
  const input = {
    style: {}, setAttribute() {}, focus() {},
    select() { state.selected = true; },
    remove() { state.removed = true; }
  };
  return {
    state,
    body: { appendChild() {} },
    createElement() { return input; },
    execCommand(command) { assert.equal(command, "copy"); return copyResult; }
  };
}

test("copy uses the document command only when its event contains the exact text", async () => {
  const documentRef = clipboardDocument(true);
  let listener, clipboardText = "";
  documentRef.addEventListener = (_type, fn) => { listener = fn; };
  documentRef.removeEventListener = () => { listener = null; };
  documentRef.execCommand = () => {
    listener({ clipboardData: { setData(_type, value) { clipboardText = value; } },
      preventDefault() {}, stopImmediatePropagation() {} });
    return true;
  };
  await copyText("batch prompt", { documentRef, clipboard: { writeText() { throw new Error("should not run"); } } });
  assert.equal(clipboardText, "batch prompt");
  assert.equal(documentRef.state.selected, true);
  assert.equal(documentRef.state.removed, true);
});

test("a reported copy success without a copy event falls back instead of claiming a stale clipboard", async () => {
  const documentRef = clipboardDocument(true);
  let clipboardText = "old prompt";
  await copyText("new prompt", { documentRef, clipboard: { async writeText(value) { clipboardText = value; } } });
  assert.equal(clipboardText, "new prompt");
});

test("copy event sets the exact Prompt payload and releases its listener before subsequent copies", async () => {
  const doc=clipboardDocument(true);let listener,clip='previous translation',prevented=false;
  doc.addEventListener=(type,fn,capture)=>{assert.equal(type,'copy');assert.equal(capture,true);listener=fn;};
  doc.removeEventListener=(type,fn)=>{assert.equal(fn,listener);listener=null;};
  doc.execCommand=()=>{listener({clipboardData:{setData(type,value){assert.equal(type,'text/plain');clip=value;}},preventDefault(){prevented=true;},stopImmediatePropagation(){}});return true;};
  await copyText('original batch Prompt',{documentRef:doc,clipboard:{}});
  assert.equal(clip,'original batch Prompt');assert.equal(prevented,true);assert.equal(listener,null);
});

test("copy falls back to Clipboard API and then the video page", async () => {
  const documentRef = clipboardDocument(false);
  let pageValue = "";
  await copyText("batch prompt", {
    documentRef,
    clipboard: { async writeText() { throw new Error("iframe denied"); } },
    pageCopy: async (value) => { pageValue = value; return true; }
  });
  assert.equal(pageValue, "batch prompt");
  assert.equal(documentRef.state.removed, true);
});

test("copy reports failure when every route is blocked", async () => {
  await assert.rejects(copyText("batch prompt", {
    documentRef: clipboardDocument(false),
    clipboard: { async writeText() { throw new Error("denied"); } },
    pageCopy: async () => false
  }), /浏览器阻止了自动复制/);
});

test("embedded or policy-blocked frames skip the forbidden Clipboard API", async () => {
  for (const options of [
    { allowAsyncClipboard: false },
    { documentRef: { ...clipboardDocument(false), permissionsPolicy: { allowsFeature: () => false } } }
  ]) {
    let usedPage = false;
    await copyText("batch prompt", {
      documentRef: clipboardDocument(false),
      ...options,
      clipboard: { writeText() { throw new Error("must not call blocked API"); } },
      pageCopy: async () => { usedPage = true; return true; }
    });
    assert.equal(usedPage, true);
  }
});
