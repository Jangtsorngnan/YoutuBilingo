// Generated from extension/shared/browser-scope.js; edit the shared source.
// Only browser bridge bookkeeping is renamed; Chrome permissions and APIs are unchanged.
export function browserScope(api,site) {
  if(!["youtube","bilibili","kick","local","hint"].includes(site)) return api;
  const wrap=area=>({
    async get(key) {
      const scoped=`${key}:${site}`,data=await api.storage[area].get([scoped,key]);
      if(data[scoped]!==undefined) return{[key]:data[scoped]};
      if(site==="youtube" && data[key]!==undefined) {await api.storage[area].set({[scoped]:data[key]});await api.storage[area].remove(key);return{[key]:data[key]};}
      return{};
    },
    set(values){return api.storage[area].set(Object.fromEntries(Object.entries(values).map(([key,value])=>[`${key}:${site}`,value])));},
    remove(key){return api.storage[area].remove(`${key}:${site}`);}
  });
  return{...api,storage:{...api.storage,local:wrap("local"),session:wrap("session")}};
}
