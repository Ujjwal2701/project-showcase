// Native Ollama protocol; never uses the hosted provider gateway.
export const RUNTIME = 'http://127.0.0.1:11435';
export class LocalError extends Error { constructor(code) { super(code); this.code=code; } }
export function errorCode(status, text='') {
  if (/out of memory|requires more.*memory|not enough.*memory|failed to allocate|cuda.*alloc/i.test(text)) return 'local_memory';
  return status===404?'missing_model':status===503?'overloaded':status===401||status===403?'permission':'provider_error';
}
export async function installed(fetcher=fetch,signal) {
  const r=await fetcher(RUNTIME+'/api/tags',{signal:signal??AbortSignal.timeout(5000),redirect:'error'});
  if(!r.ok)throw new LocalError(errorCode(r.status));
  const d=await r.json();if(!Array.isArray(d.models))throw new LocalError('malformed_stream');
  return d.models.filter(m=>typeof m.name==='string' && m.name.length<=200 && Number.isFinite(m.size) && m.size>0 && !m.remote_host && !m.remote_model && !/cloud/i.test(m.name)).map(m=>({name:m.name,size:m.size,digest:typeof m.digest==='string'?m.digest:''}));
}
export async function* localChat(model,messages,signal,fetcher=fetch,contextTokens=2048) {
  const models=await installed(fetcher,signal);
  if(!models.some(m=>m.name===model))throw new LocalError('missing_model');
  const r=await fetcher(RUNTIME+'/api/chat',{method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({model,messages,stream:true,keep_alive:0,options:{num_ctx:contextTokens,num_predict:512}})});
  if(!r.ok)throw new LocalError(errorCode(r.status,(await r.text()).slice(0,8192)));
  if(!r.body)throw new LocalError('disconnected');
  const reader=r.body.getReader(),decoder=new TextDecoder();let buffer='',size=0,terminal=false;
  const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
  function parse(line) {
    let d;try{d=JSON.parse(line);}catch{throw new LocalError('malformed_stream');}
    if(d.error)throw new LocalError(errorCode(500,String(d.error)));
    if(typeof d.done!=='boolean'||typeof d.model!=='string'||d.model!==model)throw new LocalError('malformed_stream');
    if(d.message && (d.message.role!=='assistant'||typeof d.message.content!=='string'))throw new LocalError('malformed_stream');
    return d;
  }
  try {
    while(!terminal){
      if(signal.aborted)throw new LocalError('cancelled');
      const {value,done}=await reader.read();if(signal.aborted)throw new LocalError('cancelled');
      buffer+=done?decoder.decode():decoder.decode(value,{stream:true});
      if(buffer.length>262144)throw new LocalError('malformed_stream');
      const lines=buffer.split('\n');buffer=lines.pop()??'';if(done&&buffer.trim()){lines.push(buffer);buffer='';}
      for(const line of lines){if(!line.trim())continue;const d=parse(line);const text=d.message?.content??'';size+=text.length;if(size>2000000)throw new LocalError('malformed_stream');if(text)yield {type:'delta',text};if(d.done){terminal=true;yield {type:'complete',reason:d.done_reason??'stop',metrics:{tokens:d.eval_count??null,generationNs:d.eval_duration??null,totalNs:d.total_duration??null}};break;}}
      if(done)break;
    }
    if(!terminal)throw new LocalError('disconnected');
  }finally{signal.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});reader.releaseLock();}
}
