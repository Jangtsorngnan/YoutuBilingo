import test from 'node:test';
import assert from 'node:assert/strict';
import { centerSubtitleRow } from '../shared/list-follow.js';

test('active subtitle is centered in the list without scrolling the outer page', () => {
  const list = { scrollTop: 30, getBoundingClientRect: () => ({ top:100, height:300 }) };
  const row = { getBoundingClientRect: () => ({ top:350, height:40 }) };
  assert.equal(centerSubtitleRow(list,row),true);
  assert.equal(list.scrollTop,150);
  assert.equal(centerSubtitleRow(list,null),false);
  assert.equal(list.scrollTop,150);
});
