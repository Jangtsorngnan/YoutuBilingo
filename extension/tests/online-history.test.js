import test from 'node:test';
import assert from 'node:assert/strict';
import { clearRequestedHistory } from '../shared/online-history.js';
import { createRecordStorage } from '../shared/record-storage.js';

const version = '0.10.183';
const update = {reason:'update',previousVersion:'0.10.181'};
const request = async () => ({clearOnlineHistoryOnUpgrade:version,beforeVersion:'0.10.182'});
function store(data) {
  return {
    async get(keys) {
      return keys == null ? structuredClone(data) : Object.fromEntries(
        [keys].flat().filter(key=>Object.hasOwn(data,key)).map(key=>[key,structuredClone(data[key])]));
    },
    async set(values) { Object.assign(data, structuredClone(values)); },
    async remove(keys) { for (const key of [keys].flat()) delete data[key]; }
  };
}
function setup(primary, archive={}) {
  const api = {runtime:{getManifest:()=>({version})},storage:{local:store(primary)}};
  const storage = createRecordStorage(api,store(archive));
  return (details, read=request) => clearRequestedHistory(api, details, storage, read);
}
test('requested upgrade deletes old online projects in both stores, leaves preferences and local work intact', async()=>{
  const keep = {
    settings:{apiKey:'unchanged'},sharedTranslationTerms:'keep',kickPanelVisible:true,
    'source:local':{sourceId:'local|smart',videoId:'project'},
    'translation:local':{sourceKey:'source:local',videoId:'project',url:'https://www.youtube.com/watch?v=original'},
    'local-project:current':{projectId:'project'},'subtitleOffset:project':2,'geminiJob:local':{id:'local'}
  };
  const primary = {
    ...structuredClone(keep),
    'subtitle:youtube:a':{entries:[{layouts:{raw:'source:a',smart:'source:b'}}]},
    'source:a':{videoId:'a'},'source:b':{videoId:'a'},'translation:a':{sourceKey:'source:a',notes:{1:'note'}},
    'subtitleOffset:a':1,'qwenJob:youtube':{id:'1'},geminiJob:{planKey:'translation:a:100'},
    'import:abc123':{videoId:'abc123'},'translation:abc':{sourceKey:'import:abc123'},
    'subtitle:kick:kick%3A%2Fabc':{entries:[]},'subtitleOffset:kick:/abc':3,
    'source:bili':{videoId:'bili:123:p1'},'translation:bili':{sourceKey:'source:bili'},
    'source:old':{videoId:'old',url:'https://www.youtube.com/watch?v=old'}
  };
  const backup = {'source:b':{videoId:'a'},'translation:b':{sourceKey:'source:b'},'import:kick:/abc':{cues:[]}};
  const run = setup(primary,backup);
  await run(update);
  assert.deepEqual(backup,{});
  assert.deepEqual(primary,{...keep,onlineHistoryClearedFor:version});
  primary['source:a'] = {videoId:'a',url:'https://www.youtube.com/watch?v=a'};
  await run(update);
  assert.ok(primary['source:a']);
});
test('install, startup, release build, same-version reload and downgrade leave history alone',async()=>{
  const primary={'import:a':{videoId:'a'}};
  const run=setup(primary);
  await run({reason:'install'});
  await run(undefined);
  await run(update,async()=>null);
  await run(update,async()=>({clearOnlineHistoryOnUpgrade:'0.10.181'}));
  await run({...update,previousVersion:'0.10.182'});
  await run({...update,previousVersion:version});
  await run({...update,previousVersion:'0.11.0'});
  assert.deepEqual(primary,{'import:a':{videoId:'a'}});
});
test('an invalid bulk key does not remove even a single record',async()=>{
  const data = {'import:a':{},settings:{}};
  const storage = createRecordStorage({storage:{local:store(data)}},store({}));
  await assert.rejects(storage.remove(['import:a','settings']));
  assert.deepEqual(data,{'import:a':{},settings:{}});
});
