import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createConnection } from 'node:net';
import { installed, localChat, LocalError } from './ollama.mjs';
const ROOT=dirname(fileURLToPath(import.meta.url));
export function makeServer({assets=resolve(ROOT,'web'),fetcher=fetch,timeoutMs=120000}={}) {
 const active=new Map(),seen=new Set();
 return createServer(async(req,res)=>{
  const expectedHost='127.0.0.1:'+req.socket.localPort,host=req.headers.host,origin='http://'+expectedHost;
  res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Cache-Control','no-store');
  const json=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  if(host!==expectedHost||(req.headers.origin&&req.headers.origin!==origin)||req.headers['sec-fetch-site']==='cross-site')return json(403,{error:'permission'});
  let path;try{path=new URL(req.url,origin).pathname;}catch{return json(400,{error:'invalid_request'});}
  try {
   if(path==='/api/providers'&&req.method==='GET'){
    const models=await installed(fetcher);
    return json(200,models.map(m=>({id:m.name,name:'Ollama · '+m.name,modelId:m.name,provider:'custom',adapter:'openai-compatible',baseUrl:'http://127.0.0.1:11435',revision:1,hasKey:true,temperature:0,topP:1,maxTokens:512,capabilities:{modelId:m.name,text:true,stream:true,temperature:false,topP:false,outputLimit:'none',source:'conservative'}})));
   }
   if(path==='/api/local/status'&&req.method==='GET')return json(200,{available:true,models:await installed(fetcher),runtime:'Ollama',endpoint:'127.0.0.1:11435',cloudFallback:false});
   if(path.startsWith('/api/')){
    if(req.method!=='POST'||req.headers['x-chat-request']!=='1'||req.headers['content-type']!=='application/json')return json(403,{error:'permission'});
    let body='',bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>1024*1024)return json(413,{error:'invalid_request'});body+=chunk;}
    let d;try{d=JSON.parse(body);}catch{return json(400,{error:'invalid_request'});}
    if(!d||typeof d.requestId!=='string'||d.requestId.length>100)return json(400,{error:'invalid_request'});
    if(path==='/api/local/cancel'){active.get(d.requestId)?.abort();return json(200,{cancelled:true});}
    if(path!=='/api/local/chat')return json(404,{error:'not_found'});
    if(active.size)return json(409,{error:'busy'});if(seen.has(d.requestId))return json(409,{error:'duplicate'});
    if(d.contextTokens!==undefined&&(!Number.isInteger(d.contextTokens)||d.contextTokens<1024||d.contextTokens>131072))return json(400,{error:'invalid_request'});
    if(d.features?.think||d.features?.search||d.messages?.some?.(m=>m.images?.length))return json(400,{error:'unsupported_attachment'});
    if(typeof d.profileId!=='string'||!Array.isArray(d.messages)||!d.messages.length||d.messages.length>200||d.messages.some(m=>!m||!['user','assistant'].includes(m.role)||typeof m.content!=='string'||m.content.length>100000))return json(400,{error:'invalid_request'});
    const abort=new AbortController();active.set(d.requestId,abort);seen.add(d.requestId);if(seen.size>1000)seen.delete(seen.values().next().value);
    let timeout=false;const timer=setTimeout(()=>{timeout=true;abort.abort();},timeoutMs);
    res.on('close',()=>abort.abort());res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});
    const emit=e=>{if(!res.destroyed)res.write('data: '+JSON.stringify(e)+'\n\n');};
    try{for await(const e of localChat(d.profileId,d.messages,abort.signal,fetcher,d.contextTokens??2048))emit(e);}
    catch(e){emit({type:'error',code:timeout?'timeout':abort.signal.aborted?'cancelled':e instanceof LocalError?e.code:'local_unavailable'});}
    finally{clearTimeout(timer);active.delete(d.requestId);res.end();}return;
   }
   if(req.method!=='GET')return json(405,{error:'invalid_request'});
   const name=path==='/'?'index.html':decodeURIComponent(path.slice(1));const file=resolve(assets,name);
   if(!file.startsWith(assets+'/'))return json(403,{error:'permission'});
   const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2','.ico':'image/x-icon'};
   if(!mime[extname(file)])return json(404,{error:'not_found'});
   const data=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]});res.end(data);
  }catch(e){if(!res.headersSent)json(503,{error:e instanceof LocalError?e.code:'local_unavailable'});else res.end();}
 });
}
async function main(){
 // Never reuse an unknown daemon: the managed child must inherit cloud-off settings.
 const occupied=await new Promise(resolve=>{const c=createConnection({host:'127.0.0.1',port:11435});c.once('connect',()=>{c.destroy();resolve(true);});c.once('error',()=>resolve(false));});
 if(occupied)throw Error('Port 11435 is already occupied. Stop that process before launching this companion.');
 const child=spawn('ollama',['serve'],{env:{...process.env,OLLAMA_HOST:'127.0.0.1:11435',OLLAMA_NO_CLOUD:'1',OLLAMA_CONTEXT_LENGTH:'2048',OLLAMA_NUM_PARALLEL:'1',OLLAMA_MAX_LOADED_MODELS:'1'},stdio:['ignore','ignore','ignore']});
 const server=makeServer();let stopping=false;
 const stop=()=>{if(stopping)return;stopping=true;server.close();child.kill();setTimeout(()=>process.exit(0),300).unref();};
 child.on('error',()=>{console.error('Ollama could not start. Install Ollama and make its executable available on PATH.');stop();});
 child.on('exit',()=>{if(!stopping){console.error('Local runtime exited. Check installation, model directory permissions, and available RAM. No cloud fallback was used.');stop();}});
 server.on('error',()=>{console.error('Cannot listen on 127.0.0.1:3210. Close the other companion.');stop();});
 process.on('SIGINT',stop);process.on('SIGTERM',stop);
 server.listen(3210,'127.0.0.1',()=>console.log('Local-only app: http://127.0.0.1:3210 — cloud fallback disabled. Ctrl+C to stop.'));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error(e.message);process.exitCode=1;});
