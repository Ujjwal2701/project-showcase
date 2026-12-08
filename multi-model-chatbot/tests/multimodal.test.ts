import {test} from 'node:test';
import assert from 'node:assert/strict';
import {multimodalPayload,validateFeatures,imageData,sourceLinks} from '../shared/multimodal.ts';
import {applyEvent,type Profile,type Message} from '../shared/chat.ts';
import {openAICompatible} from '../server/adapter.ts';
import {fileKind,decodeText,attachedPrompt} from '../src/multimodal/files.ts';
import {microphonePermission,voiceFailure,voiceInputAvailable} from '../src/multimodal/voice.ts';
import {exportHistory,importHistory,emptyWorkspace} from '../src/storage/history.ts';
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
const p:Profile={id:'p',name:'test',provider:'openai',adapter:'openai-compatible',baseUrl:'https://api.openai.com/v1',modelId:'vision-reasoning-model',temperature:.7,topP:1,maxTokens:128,hasKey:true,revision:1,capabilities:{modelId:'vision-reasoning-model',text:true,stream:true,temperature:false,topP:false,outputLimit:'none',source:'manual',images:true,reasoning:'medium'}};
test('vision payload contains exact inline image and extracted text; Think maps to effort',()=>{
 const text=attachedPrompt('Read this',[{id:'1',name:'notes.txt',kind:'text',value:'actual file contents',bytes:20}]);const payload=multimodalPayload(p,[{role:'user',content:text,images:[png]}],{think:true});assert.equal(payload.reasoning_effort,'medium');assert.deepEqual(payload.messages[0].content,[{type:'text',text},{type:'image_url',image_url:{url:png}}]);assert.match(text,/actual file contents/);
});
test('capability mismatch, stale model capabilities, and unsupported providers fail closed',()=>{
 for(const profile of [{...p,capabilities:{...p.capabilities!,images:false}},{...p,modelId:'different'},{...p,provider:'groq' as const}])assert.throws(()=>validateFeatures(profile,[{role:'user',content:'x',images:[png]}]),/unsupported_attachment/);
 assert.throws(()=>validateFeatures(p,[],{search:true}),/unsupported_search/);assert.throws(()=>validateFeatures({...p,capabilities:{...p.capabilities!,reasoning:'none'}},[],{think:true}),/unsupported_reasoning/);
});
test('OpenRouter real web plugin configured explicitly; off overrides account default',()=>{
 const r={...p,provider:'openrouter' as const,baseUrl:'https://openrouter.ai/api/v1',capabilities:{...p.capabilities!,reasoning:'none' as const,search:true}};
 assert.deepEqual(multimodalPayload(r,[],{search:true}).plugins,[{id:'web',engine:'exa',max_results:3}]);assert.deepEqual(multimodalPayload(r,[],{}).plugins,[{id:'web',enabled:false}]);
});
test('stream emits safe citation links and answer text, never hidden reasoning',async()=>{
 const f=async(_url:any,init:any)=>{const b=JSON.parse(init.body);assert.equal(b.reasoning_effort,'medium');return new Response('data: '+JSON.stringify({choices:[{index:0,delta:{content:'Answer',reasoning:'HIDDEN',annotations:[{type:'url_citation',url_citation:{url:'https://example.com',title:'Source'}}]},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});};const events=[];for await(const e of openAICompatible(f as typeof fetch).stream({profile:p,credential:'test',messages:[{role:'user',content:'Hi',images:[png]}],features:{think:true},signal:new AbortController().signal}))events.push(e);assert.ok(!JSON.stringify(events).includes('HIDDEN'));assert.equal(events[0].type,'sources');
});
test('invalid images, disguised SVG, oversized files, unsupported PDF and bad UTF8 rejected',()=>{
 assert.equal(imageData(png),png);assert.throws(()=>imageData('data:image/png;base64,PHN2Zz4='));assert.throws(()=>imageData('https://evil.example/picture'));assert.throws(()=>fileKind('x.pdf','application/pdf',100));assert.throws(()=>fileKind('x.png','image/png',3*1024*1024));assert.throws(()=>fileKind('x.txt','text/plain',0));assert.throws(()=>decodeText(new Uint8Array([255]).buffer));assert.throws(()=>decodeText(new Uint8Array([0]).buffer));assert.equal(decodeText(new TextEncoder().encode('hello').buffer),'hello');
});
test('safe sources reject executable links and credentials; persisted images and sources round trip',()=>{
 assert.deepEqual(sourceLinks([{type:'url_citation',url_citation:{url:'javascript:alert(1)'}},{type:'url_citation',url_citation:{url:'https://user:pass@example.com'}}]),[]);
 const m:Message={id:'m',role:'user',text:'file text',images:[png],attachmentNames:['x.png'],state:'complete',features:{search:false}};const a=applyEvent({id:'a',role:'assistant',text:'',state:'streaming'},{type:'sources',sources:[{url:'https://example.com',title:'source'}]});const w={...emptyWorkspace(),threads:[{id:'t',title:'test',draft:'',messages:[m,a],createdAt:1,updatedAt:1}]};const copy=importHistory(exportHistory(w));assert.equal(copy.threads[0].messages[0].images![0],png);assert.equal(copy.threads[0].messages[1].sources![0].title,'source');
});
test('explicit microphone permission request, released tracks, denial is actionable',async()=>{
 let stopped=false,asked=false;await microphonePermission({getUserMedia:async options=>{assert.deepEqual(options,{audio:true});asked=true;return {getTracks:()=>[{stop:()=>{stopped=true;}}]} as unknown as MediaStream;}});assert.ok(asked&&stopped);
 await assert.rejects(microphonePermission({getUserMedia:async()=>{throw new DOMException('denied','NotAllowedError');}}));assert.match(voiceFailure('NotAllowedError'),/permission denied/);
});

test('network-dependent speech is disabled offline, locally and in unsupported browsers',()=>{assert.equal(voiceInputAvailable(true,false,false),false);assert.equal(voiceInputAvailable(true,true,true),false);assert.equal(voiceInputAvailable(false,true,false),false);assert.equal(voiceInputAvailable(true,true,false),true);});

test('M8 rejects feature arrays and unknown feature keys',()=>{
 const p:Profile={id:'x',name:'x',provider:'openai',adapter:'openai-compatible',baseUrl:'https://api.openai.com/v1',modelId:'x',revision:1,hasKey:true,temperature:0,topP:1,maxTokens:10};
 for(const features of [[],{unknown:true}])assert.throws(()=>validateFeatures(p,[{role:'user',content:'hi'}],features as any));
});
