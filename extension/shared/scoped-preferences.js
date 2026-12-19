const sites=["youtube","bilibili","kick","local"];
const fields=["deepseekMode","qwenMode","geminiMode","chatgptMode","webChatProvider","translationCardOrder"];
let writes=Promise.resolve();
export async function loadScopedPreference(field,site) {
  if(!fields.includes(field)||!sites.includes(site)) throw new Error("未知场景偏好");
  const keys=sites.map(value=>`${field}:${value}`),data=await chrome.storage.local.get([field,...keys]),missing={};
  for(const key of keys) if(data[key]===undefined) missing[key]=field.endsWith("Mode")?(data[field]==="new"?"new":"reuse"):field==="webChatProvider"?(data[field]==="qwen"?"qwen":"deepseek"):(Array.isArray(data[field])?data[field]:["api","manual","polish","notes","google"]);
  if(Object.keys(missing).length) await chrome.storage.local.set(missing);
  return data[`${field}:${site}`]??missing[`${field}:${site}`];
}
export function saveScopedPreference(field,site,value) {
  const work=writes.then(async()=>{await loadScopedPreference(field,site);await chrome.storage.local.set({[`${field}:${site}`]:value});});
  writes=work.catch(()=>{});return work;
}
export async function copyWindowPreferences(from,to) {
  const data=await chrome.storage.local.get(["captionPanelSize","captionPanelVisible","bilibiliPanelHeight","bilibiliPanelVisible","localPanelSize"]);
  const size=from==="youtube"?data.captionPanelSize:from==="bilibili"?{height:data.bilibiliPanelHeight}:data.localPanelSize;
  const height=Number(size?.height)||570,width=Number(size?.width)||350,updates={};
  if(to==="youtube") {updates.captionPanelSize={width:Math.min(10000,Math.max(320,width)),height:Math.min(1100,Math.max(280,height))};updates.captionPanelVisible=(from==="bilibili"?data.bilibiliPanelVisible:data.captionPanelVisible)!==false;}
  if(to==="bilibili") {updates.bilibiliPanelHeight=Math.min(1100,Math.max(280,height));updates.bilibiliPanelVisible=(from==="youtube"?data.captionPanelVisible:data.bilibiliPanelVisible)!==false;}
  if(to==="local") updates.localPanelSize={width:Math.min(700,Math.max(280,width)),height:Math.min(1600,Math.max(280,height))};
  await chrome.storage.local.set(updates);return{width,height};
}
