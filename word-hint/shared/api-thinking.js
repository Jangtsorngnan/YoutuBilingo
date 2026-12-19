// Generated from extension/shared/api-thinking.js; edit the shared source.
// Shared model-specific thinking controls. Unknown models keep their own defaults.
export function thinkingOptions(settings) {
  const host=new URL(settings.apiBaseUrl).hostname,model=settings.model.toLowerCase();
  const options=[{id:'default',name:'模型默认',parameters:{}}];
  const add=(id,name,parameters)=>options.push({id,name,parameters});
  if(host==='generativelanguage.googleapis.com'&&/^gemini-3\.1-flash-lite(?:-preview)?$/.test(model)){
    for(const [id,name] of [['minimal','最低（最快）'],['low','低'],['medium','中'],['high','高']])add(id,name,{reasoning_effort:id});
  }else if(host==='generativelanguage.googleapis.com'&&/^gemini-2\.5-flash(?:-lite)?$/.test(model)){
    for(const [id,name] of [['none','关闭'],['low','低'],['medium','中'],['high','高']])add(id,name,{reasoning_effort:id});
  }else if(host==='open.bigmodel.cn'&&/^glm-4\.[567](?:-flash)?$/.test(model)){
    add('off','关闭',{thinking:{type:'disabled'}});add('on','开启',{thinking:{type:'enabled'}});
  }else if(host==='api.siliconflow.cn'&&/^(?:pro\/)?qwen\/qwen3-(?:8b|14b|32b|30b-a3b|235b-a22b)$/.test(model)){
    add('off','关闭',{enable_thinking:false});
    for(const [id,name,budget] of [['low','低（1024 tokens）',1024],['medium','中（4096 tokens）',4096],['high','高（8192 tokens）',8192]])add(id,name,{enable_thinking:true,thinking_budget:budget});
  }
  return options;
}
