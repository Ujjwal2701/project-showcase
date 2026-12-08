// XMLHttpRequest provides real browser-to-gateway upload progress; response stays streamed.
export function uploadChat(url:string,body:string,signal:AbortSignal,onProgress:(n:number)=>void):Promise<Response>{
 return new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();let offset=0,settled=false,ended=false,controller:ReadableStreamDefaultController<Uint8Array>;
  const stream=new ReadableStream<Uint8Array>({start(c){controller=c;},cancel(){xhr.abort();}});
  const cleanup=()=>signal.removeEventListener('abort',abort);
  const fail=(code:string)=>{if(ended)return;ended=true;cleanup();const error=new Error(code);if(settled)controller.error(error);else reject(error);};
  const abort=()=>xhr.abort();
  xhr.open('POST',url);xhr.setRequestHeader('Content-Type','application/json');xhr.setRequestHeader('X-Chat-Request','1');
  xhr.upload.onprogress=e=>{if(e.lengthComputable)onProgress(Math.round(e.loaded/e.total*100));};
  xhr.upload.onload=()=>onProgress(100);
  xhr.onreadystatechange=()=>{if(xhr.readyState>=2&&!settled&&xhr.status){settled=true;resolve(new Response(stream,{status:xhr.status,headers:{'Content-Type':xhr.getResponseHeader('Content-Type')??'application/json'}}));}};
  const flush=(final=false)=>{if(ended)return;let end=xhr.responseText.length;if(!final&&end&&/[\uD800-\uDBFF]/.test(xhr.responseText[end-1]))end--;const chunk=xhr.responseText.slice(offset,end);offset=end;if(chunk)controller.enqueue(new TextEncoder().encode(chunk));};
  xhr.onprogress=()=>flush();xhr.onload=()=>{if(!settled){fail('upload_failed');return;}flush(true);ended=true;cleanup();controller.close();};
  xhr.onerror=()=>fail('upload_failed');xhr.onabort=()=>fail('cancelled');xhr.ontimeout=()=>fail('timeout');xhr.timeout=130000;
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted){fail('cancelled');return;}onProgress(0);xhr.send(body);
 });
}
