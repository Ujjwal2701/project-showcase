import {test} from 'node:test';
import assert from 'node:assert/strict';
import {uploadChat} from '../src/multimodal/upload.ts';
class FakeXHR {
 static current:FakeXHR;status=0;readyState=0;responseText='';timeout=0;upload:any={};onreadystatechange:any;onprogress:any;onload:any;onerror:any;onabort:any;ontimeout:any;
 constructor(){FakeXHR.current=this;}
 open(method:string,url:string){assert.equal(method,'POST');assert.equal(url,'/api/chat');}setRequestHeader(){}getResponseHeader(){return 'text/event-stream';}
 send(body:string){assert.equal(body,'payload');}abort(){this.onabort?.();}
 headers(){this.status=200;this.readyState=2;this.onreadystatechange();}
 chunk(value:string){this.responseText+=value;this.onprogress();}
}
test('real upload transport reports measured bytes and preserves streamed response',async()=>{
 const prior=globalThis.XMLHttpRequest;(globalThis as any).XMLHttpRequest=FakeXHR;
 try{const progress:number[]=[];const promise=uploadChat('/api/chat','payload',new AbortController().signal,n=>progress.push(n));const x=FakeXHR.current;x.upload.onprogress({lengthComputable:true,loaded:5,total:10});x.upload.onload();x.headers();const r=await promise;x.chunk('data: first\n\n');x.chunk('data: second\n\n');x.onload();assert.equal(await r.text(),'data: first\n\ndata: second\n\n');assert.deepEqual(progress,[0,50,100]);}finally{globalThis.XMLHttpRequest=prior;}
});
test('upload failure and cancellation reject explicitly rather than implying processing',async()=>{
 const prior=globalThis.XMLHttpRequest;(globalThis as any).XMLHttpRequest=FakeXHR;
 try{let p=uploadChat('/api/chat','payload',new AbortController().signal,()=>{});FakeXHR.current.onerror();await assert.rejects(p,/upload_failed/);const c=new AbortController();p=uploadChat('/api/chat','payload',c.signal,()=>{});c.abort();await assert.rejects(p,/cancelled/);}finally{globalThis.XMLHttpRequest=prior;}
});
test('cancel during streamed upload response errors reader and keeps already read bytes',async()=>{
 const prior=globalThis.XMLHttpRequest;(globalThis as any).XMLHttpRequest=FakeXHR;
 try{const c=new AbortController(),p=uploadChat('/api/chat','payload',c.signal,()=>{}),x=FakeXHR.current;x.headers();const r=await p,reader=r.body!.getReader();x.chunk('partial');assert.equal(new TextDecoder().decode((await reader.read()).value),'partial');c.abort();await assert.rejects(reader.read(),/cancelled/);}finally{globalThis.XMLHttpRequest=prior;}
});
