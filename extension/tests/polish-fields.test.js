import test from "node:test";
import assert from "node:assert/strict";
import { parseManualResponses, manualBatchMarker } from "../shared/manual-batches.js";
import {normalizeSettings} from "../shared/settings.js";
import { normalizePanelPreferences } from "../shared/panel-preferences.js";
import { segmentEnglishCues } from "../shared/segmenter.js";

const cues = [{ id: 1, text: "This is wrong" }, { id: 2, text: "Another line" }];
test("polish source reference is optional and translation method is retained",()=>{
 const preferences=normalizePanelPreferences({polishOriginal:true,polishTranslation:false,translationMethod:'manual'});
 assert.equal(preferences.polishOriginal,true);assert.equal('polishTranslation' in preferences,false);
 assert.equal(normalizePanelPreferences({polishOriginal:false}).polishOriginal,false);
 assert.equal(preferences.translationMethod,'manual');assert.equal(normalizePanelPreferences().translationMethod,'web');
});

test("trailing speaker mark follows the next speaker across a pause without extending old speech", () => {
  const result = segmentEnglishCues([{ start:0, end:2, text:"I agree >>" }, { start:5, end:7, text:"No I disagree" }]);
  assert.deepEqual(result.map(c=>c.text), ["I agree", ">> No I disagree"]);
  assert.equal(result[1].start,5);
  assert.ok(result[0].end<=2);
});


