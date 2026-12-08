import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { HistoryStore, emptyWorkspace, exportHistory, importHistory, mergeImport, historyGroups, MAX_BYTES, type Thread } from '../src/storage/history.ts';
const thread=():Thread=>({id:'one',title:'Physics',draft:'unfinished draft',createdAt:1000,updatedAt:2000,messages:[{id:'m1',role:'assistant',text:'**Electric field**',state:'complete',provenance:{provider:'openai',profileId:'p1',profileName:'Study',baseUrl:'https://api.openai.com/v1',modelId:'exact-model',revision:1}}]});
test('create, reload, search body/draft, rename, delete and export/import round trip',async()=>{
 const db=new IDBFactory(),store=new HistoryStore(db,'roundtrip');
 const w={...emptyWorkspace(),threads:[thread()],threadId:'one',blankDraft:'welcome draft'};
 await store.save(w);assert.deepEqual(await new HistoryStore(db,'roundtrip').load(),w);
 assert.equal(historyGroups(w.threads,'electric').flatMap(x=>x[1]).length,1);
 assert.equal(historyGroups(w.threads,'unfinished').length,1);
 w.threads[0].title='Renamed';await store.save(w);assert.equal((await store.load()).threads[0].title,'Renamed');
 const imported=importHistory(exportHistory(w));assert.deepEqual(imported,w);
 const merged=mergeImport(w,imported);assert.equal(merged.threads.length,3);assert.notEqual(merged.threads[1].id,w.threads[0].id);assert.deepEqual(merged.threads[1].messages[0].provenance,w.threads[0].messages[0].provenance);
 w.threads=[];w.threadId=null as any;await store.save(w);assert.equal((await store.load()).threads.length,0);
});
test('v1 IndexedDB migration preserves text, drafts, provenance and source records',async()=>{
 const db=new IDBFactory();await new Promise<void>((resolve,reject)=>{const r=db.open('migration',1);r.onupgradeneeded=()=>{r.result.createObjectStore('threads',{keyPath:'id'}).put(thread());};r.onerror=()=>reject(r.error);r.onsuccess=()=>{r.result.close();resolve();};});
 const w=await new HistoryStore(db,'migration').load();assert.deepEqual(w.threads,[thread()]);
 await new HistoryStore(db,'migration').save(w);assert.deepEqual((await new HistoryStore(db,'migration').load()).threads,[thread()]);
});
test('version 1 exports get timestamps and interruptions retain partial text',()=>{
 const t:any=thread();delete t.createdAt;delete t.updatedAt;t.messages[0].state='streaming';t.messages[0].text='partial';
 const w=importHistory(JSON.stringify({format:'multi-model-chat',version:1,workspace:{threads:[t]}}));assert.ok(w.threads[0].createdAt);assert.equal(w.threads[0].messages[0].text,'partial');assert.equal(w.threads[0].messages[0].state,'failed');assert.equal(w.threads[0].messages[0].error,'disconnected');
});
test('export uses allowlisted fields and cannot serialize provider credentials',()=>{
 const t:any=thread();t.apiKey='secret';t.messages[0].credential='secret';t.messages[0].provenance.apiKey='secret';
 const w:any={threads:[t],threadId:'one',blankDraft:'',profiles:[{apiKey:'secret'}]};const output=exportHistory(w);assert.ok(!output.includes('secret'));assert.ok(!output.includes('apiKey'));assert.ok(output.includes('exact-model'));
});
test('malformed, unknown schema, size, dates, roles and credential-bearing URLs rejected',()=>{
 assert.throws(()=>importHistory('{'));assert.throws(()=>importHistory(JSON.stringify({format:'multi-model-chat',version:99})));
 assert.throws(()=>importHistory(' '.repeat(MAX_BYTES+1)));
 for(const mutate of [(t:any)=>t.messages[0].role='system',(t:any)=>t.updatedAt=-1,(t:any)=>t.messages[0].provenance.baseUrl='https://secret@example.com/v1',(t:any)=>t.messages.push(t.messages[0])]){const t=thread();mutate(t);assert.throws(()=>exportHistory({...emptyWorkspace(),threads:[t]}));}
});
test('date groups use local calendar boundaries and descending recency',()=>{
 const now=new Date(2026,11,2,12),today=thread(),yesterday=thread(),older=thread();today.updatedAt=new Date(2026,11,2,1).getTime();yesterday.updatedAt=new Date(2026,11,1,23).getTime();older.updatedAt=new Date(2026,10,1).getTime();
 assert.deepEqual(historyGroups([older,yesterday,today],'',now).map(g=>g[0]),['Today','Yesterday','Earlier']);
});
test('unavailable storage rejects recoverably, retry succeeds and invalid save preserves data',async()=>{
 const factory=new IDBFactory(),store=new HistoryStore(factory,'failure'),w={...emptyWorkspace(),threads:[thread()]};await store.save(w);
 const real=factory.open.bind(factory);factory.open=(()=>{throw new DOMException('Disabled','SecurityError');}) as any;
 await assert.rejects(store.save(w));factory.open=real;assert.deepEqual((await store.load()).threads,w.threads);
 const bad:any={...w,threads:[{...thread(),draft:42}]};await assert.rejects(store.save(bad));assert.deepEqual((await store.load()).threads,w.threads);await store.save(w);
});
test('two tabs cannot silently overwrite each other',async()=>{
 const factory=new IDBFactory(),a=new HistoryStore(factory,'tabs'),b=new HistoryStore(factory,'tabs');await a.load();await b.load();
 const w={...emptyWorkspace(),threads:[thread()]};await a.save(w);await assert.rejects(b.save(emptyWorkspace()),/Another tab/);assert.deepEqual((await a.load()).threads,w.threads);
});
test('aborted write preserves committed records and can be retried',async()=>{
 const factory=new IDBFactory(),s=new HistoryStore(factory,'quota');const w={...emptyWorkspace(),threads:[thread()]};await s.save(w);
 const original=(s as any).open.bind(s);(s as any).open=async()=>{const db=await original();const transaction=db.transaction.bind(db);db.transaction=(...args:any[])=>{const tx=transaction(...args);if(args[1]==='readwrite')queueMicrotask(()=>tx.abort());return tx;};return db;};
 await assert.rejects(s.save(emptyWorkspace()),/not saved/);(s as any).open=original;assert.deepEqual((await s.load()).threads,w.threads);await s.save(w);
});
test('local Ollama provenance round trips but arbitrary local endpoints are rejected',()=>{
 const t:any=thread();t.messages[0].provenance.provider='ollama';t.messages[0].provenance.baseUrl='http://127.0.0.1:11435';const w={...emptyWorkspace(),threads:[t]};assert.equal(importHistory(exportHistory(w)).threads[0].messages[0].provenance?.provider,'ollama');t.messages[0].provenance.baseUrl='http://192.168.1.2:11434';assert.throws(()=>exportHistory(w));
});

test('M8 malformed imported retry images fail closed without dropping content',()=>{
 for(const images of ['not-an-array',[1,2,3]]){
 const w={threads:[{id:'t',title:'t',draft:'',createdAt:1,updatedAt:1,messages:[{id:'m',role:'assistant',state:'failed',text:'partial',context:[{role:'user',content:'keep',images}]}]}],threadId:'t',blankDraft:''};
 assert.throws(()=>importHistory(JSON.stringify({format:'multi-model-chat',version:2,workspace:w})),/context images/);
 }
});
