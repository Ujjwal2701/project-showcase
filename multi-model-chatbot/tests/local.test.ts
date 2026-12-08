import {test} from 'node:test';
import assert from 'node:assert/strict';
import {installed,localChat,RUNTIME} from '../local-runtime/ollama.mjs';
import {makeServer} from '../local-runtime/server.mjs';
const model='tiny:local', tags=()=>Response.json({models:[{name:model,size:1234},{name:'large:cloud',size:1},{name:'remote',size:2,remote_host:'https://example.com'}]});
const lines=(...d:any[])=>new Response(d.map(v=>JSON.stringify(v)).join('\n')+'\n');
const delta={model,message:{role:'assistant',content:'Hello'},done:false},end={model,message:{role:'assistant',content:'!'},done:true,eval_count:2,eval_duration:1000000000};
test('Ollama exact model routing stays loopback; only installed local models; normalizes NDJSON and metrics',async()=>{
 const urls:string[]=[];const fetcher=async(url:any,init?:any)=>{urls.push(url);if(url.endsWith('/tags'))return tags();const body=JSON.parse(init.body);assert.equal(body.model,model);assert.equal(body.stream,true);assert.equal(body.keep_alive,0);assert.equal(body.options.num_ctx,2048);assert.deepEqual(body.messages,[{role:'user',content:'Hi'}]);return lines(delta,end);};
 assert.deepEqual((await installed(fetcher)).map((m:any)=>m.name),[model]);const events=[];for await(const e of localChat(model,[{role:'user',content:'Hi'}],new AbortController().signal,fetcher))events.push(e);
 assert.equal(events.map(e=>e.text??'').join(''),'Hello!');assert.equal(events.at(-1)!.metrics!.tokens,2);assert.ok(urls.every(u=>u.startsWith(RUNTIME+'/api/')));
 await assert.rejects(async()=>{for await(const e of localChat('not-installed',[],new AbortController().signal,fetcher)){}},/missing_model/);
});
test('Ollama preserves partial output on malformed events, disconnect, and memory error',async()=>{
 for(const [tail,code] of [['not-json\n','malformed_stream'],['','disconnected'],[JSON.stringify({error:'model requires more system memory'})+'\n','local_memory']]){
  let text='';const f=async(u:any)=>u.endsWith('/tags')?tags():new Response(JSON.stringify(delta)+'\n'+tail);
  await assert.rejects(async()=>{for await(const e of localChat(model,[],new AbortController().signal,f))if(e.type==='delta')text+=e.text;},new RegExp(code));assert.equal(text,'Hello');
 }
});
test('Ollama cancel aborts stream reader and HTTP signal',async()=>{
 const c=new AbortController();let cancelled=false,upstream:AbortSignal|undefined;
 const f=async(u:any,i?:any)=>{if(u.endsWith('/tags'))return tags();upstream=i.signal;return new Response(new ReadableStream({start(s){s.enqueue(new TextEncoder().encode(JSON.stringify(delta)+'\n'));},cancel(){cancelled=true;}}));};
 const gen=localChat(model,[],c.signal,f);const first=await gen.next();assert.ok(!first.done);assert.equal(first.value.text,'Hello');c.abort();await assert.rejects(gen.next(),/cancelled/);assert.ok(upstream!.aborted);assert.ok(cancelled);
});
async function withServer(fn:(origin:string)=>Promise<void>,fetcher:any,timeoutMs=500){
 const server=makeServer({fetcher,timeoutMs});await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const addr=server.address() as any;
 try{await fn('http://127.0.0.1:'+addr.port);}finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
}
const headers={'Host':'127.0.0.1:3210','Origin':'http://127.0.0.1:3210','Content-Type':'application/json','X-Chat-Request':'1'};
const body=JSON.stringify({requestId:'test',profileId:model,messages:[{role:'user',content:'Hi'}]});
test('companion maps deadline, denies cloud gateway, rejects cross-origin and wrong Host',async()=>{
 let aborted=false;const f=async(u:any,i?:any)=>{if(u.endsWith('/tags'))return tags();return new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(JSON.stringify(delta)+'\n'));i.signal.addEventListener('abort',()=>{aborted=true;c.close();});}}));};
 await withServer(async(origin)=>{
  const headers={'Origin':origin,'Content-Type':'application/json','X-Chat-Request':'1'};
  assert.equal((await fetch(origin+'/api/local/status',{headers:{Origin:'https://other.example'}})).status,403);
  assert.equal((await fetch(origin+'/api/local/status',{headers:{...headers,Origin:'https://evil.example'}})).status,403);
  assert.equal((await fetch(origin+'/api/chat',{method:'POST',headers,body})).status,404);
  const r=await fetch(origin+'/api/local/chat',{method:'POST',headers,body});const text=await r.text();assert.match(text,/Hello/);assert.match(text,/timeout/);assert.ok(aborted);
 },f,30);
});
test('companion Stop aborts runtime and duplicate IDs do not replay',async()=>{
 let aborted=false;const f=async(u:any,i?:any)=>u.endsWith('/tags')?tags():new Response(new ReadableStream({start(c){c.enqueue(new TextEncoder().encode(JSON.stringify(delta)+'\n'));i.signal.addEventListener('abort',()=>{aborted=true;c.close();});}}));
 await withServer(async(origin)=>{
  const headers={'Origin':origin,'Content-Type':'application/json','X-Chat-Request':'1'};
  const r=await fetch(origin+'/api/local/chat',{method:'POST',headers,body});await fetch(origin+'/api/local/cancel',{method:'POST',headers,body:JSON.stringify({requestId:'test'})});assert.match(await r.text(),/cancelled/);assert.ok(aborted);
  assert.equal((await fetch(origin+'/api/local/chat',{method:'POST',headers,body})).status,409);
 },f);
});
test('HTTP memory failures are mapped without exposing runtime details',async()=>{
 const f=async(u:any)=>u.endsWith('/tags')?tags():new Response('CUDA out of memory: private diagnostic',{status:500});
 await assert.rejects(async()=>{for await(const e of localChat(model,[],new AbortController().signal,f)){}},/local_memory/);
});
test('UTF-8 split NDJSON normalizes without corrupting text',async()=>{
 const bytes=new TextEncoder().encode(JSON.stringify({...delta,message:{role:'assistant',content:'नमस्ते'}})+'\n'+JSON.stringify(end));
 const f=async(u:any)=>u.endsWith('/tags')?tags():new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(new Uint8Array([b]));c.close();}}));let result='';for await(const e of localChat(model,[],new AbortController().signal,f))result+=e.text??'';assert.equal(result,'नमस्ते!');
});
test('offline assets served locally with restrictive CSP and no cloud routes',async()=>{
 await withServer(async origin=>{const r=await fetch(origin+'/');assert.equal(r.status,200);assert.match(r.headers.get('content-security-policy')!,/connect-src 'self'/);const html=await r.text();assert.ok(!/https?:/.test(html));assert.match(html,/assets\/index-/);},async()=>{throw Error('No runtime request expected');});
});
