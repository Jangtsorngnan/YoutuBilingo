const isRecord=key=>/^(source|translation|import|subtitle):/u.test(key);
const notifications=typeof window!=="undefined" && typeof BroadcastChannel!=="undefined" ? new BroadcastChannel("vcaption-record-storage") : null;
export function onRecordRemoved(listener) {
  notifications?.addEventListener("message",event=>{if(event.data?.type==="removed")listener(event.data.key);});
}
export function onRecordChanged(listener) {
  notifications?.addEventListener("message",event=>{if(event.data?.type==="updated")listener(event.data.key);});
}
export function isStorageQuota(error) {return /quota|kQuotaBytes|存储空间/iu.test(error?.message || String(error));}
export function storageError(error) {
  const message=isStorageQuota(error)?"本机存储空间不足，回复已保留。请先导出备份，再清理不需要的字幕版本并重试保存；更换翻译服务不能解决存储问题。":`本机保存失败，回复已保留：${error?.message || String(error)}`;
  return Object.assign(new Error(message),{code:"STORAGE_WRITE",cause:error});
}
let database;
export function openRecordArchive() {
  database ??= new Promise((resolve,reject)=>{
    if(typeof indexedDB==="undefined") {reject(new Error("本机备用存储不可用"));return;}
    const request=indexedDB.open("vcaption-record-archive",1);
    request.onupgradeneeded=()=>request.result.createObjectStore("records",{keyPath:"key"});
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    request.onblocked=()=>reject(new Error("备用存储被旧页面占用，请关闭旧字幕面板"));
  }).catch(error=>{database=undefined;throw error;});
  return database;
}
const archive={
  async get(keys) {
    if(typeof indexedDB==="undefined") return{};
    const db=await openRecordArchive();
    const store=db.transaction("records").objectStore("records");
    if(keys) return Object.fromEntries((await Promise.all(keys.map(key=>new Promise((resolve,reject)=>{
      const request=store.get(key);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    })))).filter(Boolean).map(record=>[record.key,record.value]));
    return new Promise((resolve,reject)=>{
      const request=store.getAll();
      request.onsuccess=()=>resolve(Object.fromEntries(request.result.filter(record=>!keys || keys.includes(record.key)).map(record=>[record.key,record.value])));
      request.onerror=()=>reject(request.error);
    });
  },
  async set(values) {
    const db=await openRecordArchive();
    return new Promise((resolve,reject)=>{
      const transaction=db.transaction("records","readwrite"),store=transaction.objectStore("records");
      for(const [key,value] of Object.entries(values)) store.put({key,value});
      transaction.oncomplete=resolve;transaction.onerror=()=>reject(transaction.error);transaction.onabort=()=>reject(transaction.error);
    });
  },
  async remove(keys) {
    if(typeof indexedDB==="undefined") return;
    const db=await openRecordArchive();
    return new Promise((resolve,reject)=>{
      const transaction=db.transaction("records","readwrite"),store=transaction.objectStore("records");
      for(const key of Array.isArray(keys)?keys:[keys])store.delete(key);
      transaction.oncomplete=resolve;transaction.onerror=()=>reject(transaction.error);transaction.onabort=()=>reject(transaction.error);
    });
  }
};
export function createRecordStorage(api,backup=archive) {
  let writes=Promise.resolve();
  return{
    async get(keys=null) {
      // Reads after a queued edit/delete must observe the completed operation.
      await writes.catch(()=>{});
      const list=keys===null?null:Array.isArray(keys)?keys:[keys];
      const [primary,secondary]=await Promise.all([api.storage.local.get(keys),backup.get(list)]);
      return{...primary,...secondary};
    },
    set(values) {
      if(Object.keys(values).some(key=>!isRecord(key))) return Promise.reject(new Error("备用存储只接受字幕与译文"));
      const snapshot=structuredClone(values);
      const operation=writes.catch(()=>{}).then(async()=>{
        const archived=await backup.get(Object.keys(snapshot));
        const cold={},hot={};for(const [key,value] of Object.entries(snapshot)) (Object.hasOwn(archived,key)?cold:hot)[key]=value;
        if(Object.keys(cold).length) await backup.set(cold);
        if(Object.keys(hot).length) {
          try{await api.storage.local.set(hot);}
          catch(error){if(!isStorageQuota(error))throw error;await backup.set(hot);}
        }
        for (const key of Object.keys(snapshot)) notifications?.postMessage({type:"updated",key});
      });
      writes=operation;return operation.catch(error=>{throw storageError(error);});
    },
    remove(key) {
      const keys=Array.isArray(key)?[...new Set(key)]:[key];
      if(!keys.every(k=>typeof k==="string" && isRecord(k)))return Promise.reject(new Error("不允许删除该数据"));
      const operation=writes.catch(()=>{}).then(async()=>{
        if(!keys.length)return;
        const target=keys.length===1?keys[0]:keys;
        await api.storage.local.remove(target);
        await backup.remove(target);
        for(const removed of keys)notifications?.postMessage({type:"removed",key:removed});
      });
      writes=operation;return operation.catch(error=>{throw storageError(error);});
    }
  };
}
let records,recordApi;
function currentStorage(){if(recordApi!==globalThis.chrome){recordApi=globalThis.chrome;records=createRecordStorage(recordApi);}return records;}
export const readRecords=keys=>currentStorage().get(keys);
export const writeRecords=values=>currentStorage().set(values);
export const removeRecord=key=>currentStorage().remove(key);
