// Generated from extension/shared/web-chat-request.js; edit the shared source.
// Single completion through the same managed browser bridge as subtitle tasks.
export async function requestWebChat(bridge,{taskId,prompt,provider,signal,timeoutSeconds=300}){
  const prefix=provider==='qwen'?'QWEN':'DEEPSEEK';
  const marker=`VCT-${taskId.replaceAll('-','').slice(0,8)}-B1of1`;
  const payload={site:'hint',task:'lookup',marker,expectedArea:'查词',thinking:false};
  let job;
  const cancel=()=>{bridge.handle({...payload,type:`${prefix}_STATUS`}).then(({job:active})=>{
    const target=job||active;
    if(target?.marker===marker)return bridge.handle({...payload,type:`${prefix}_RELEASE`,id:target.id});
  }).catch(()=>{});};
  signal?.throwIfAborted();signal?.addEventListener('abort',cancel,{once:true});
  try{
    const deadline=Date.now()+timeoutSeconds*1000;
    let sent;
    do{
      signal?.throwIfAborted();
      sent=await bridge.handle({...payload,type:`${prefix}_SEND`,prompt:prompt+`\n首行原样返回 ${marker}，随后输出解释。`});
      if(sent.pending&&!sent.attempted)await new Promise(resolve=>setTimeout(resolve,250));
    }while(sent.pending&&!sent.attempted&&Date.now()<deadline);
    job=sent.job;
    signal?.throwIfAborted();
    if(!sent.ok&&(!sent.attempted||sent.blocked))throw new Error(sent.error||'网页未发送，请先登录');
    while(Date.now()<deadline){
      signal?.throwIfAborted();
      const reply=await bridge.handle({...payload,type:`${prefix}_READ`,id:job.id});
      if(reply.canceled||reply.job?.id!==job.id)throw new Error('网页查词任务已停止');
      if(reply.ok)return reply.text.slice(reply.text.toLowerCase().indexOf(marker.toLowerCase())+marker.length).trim();
      if(!reply.pending)throw new Error(reply.error||'无法读取网页回复');
      await new Promise(resolve=>setTimeout(resolve,750));
    }
    throw new Error('网页回复超时，请检查登录和生成状态');
  }finally{
    signal?.removeEventListener('abort',cancel);
    if(job)await bridge.handle({...payload,type:`${prefix}_RELEASE`,id:job.id}).catch(()=>{});
  }
}
