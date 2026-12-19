const KEY = 'local-project:current';
let database;
const channel = typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('vcaption-local-project-management') : null;
async function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('vcaption-local-player', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('projects');
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('请关闭旧版本地工作台后重试'));
  }).catch(error => { database = undefined; throw error; });
  return database;
}
export async function readLocalProject() {
  if (typeof indexedDB === 'undefined') return {};
  const {current}=await readLocalProjectState();
  return current?.cues?.length ? {[KEY]:current} : {};
}
export async function readLocalProjectState() {
  const db = await openDatabase();
  const store=db.transaction('projects').objectStore('projects');
  const read=key=>new Promise((resolve,reject)=>{
    const request=store.get(key);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
  const [current,revision]=await Promise.all([read('current'),read('managementRevision')]);
  return {current,revision:revision||''};
}
export async function manageLocalProject(value) {
  await saveLocalProjectState(value);
  channel?.postMessage({ type: 'updated' });
}
export async function saveLocalProjectState(value,expectedRevision) {
  const action = async () => {
    const db = await openDatabase();
    await new Promise((resolve, reject) => {
      const transaction = db.transaction('projects', 'readwrite'), store = transaction.objectStore('projects');
      const write=()=>{
        if (value === undefined) store.delete('current'); else store.put(value, 'current');
        if(expectedRevision===undefined)store.put(crypto.randomUUID(), 'managementRevision');
      };
      if(expectedRevision===undefined)write();
      else {
        const check=store.get('managementRevision');
        check.onsuccess=()=>{
          if((check.result||'')!==expectedRevision){transaction.abort();reject(new Error('工程已在设置页更新，请等待同步'));return;}
          write();
        };
      }
      transaction.oncomplete = resolve; transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error);
    });
  };
  return globalThis.navigator?.locks?.request ? navigator.locks.request('vcaption-local-player-management', action) : action();
}
