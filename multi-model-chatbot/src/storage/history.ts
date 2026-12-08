import {imageData,sourceLinks} from "../../shared/multimodal.ts";
import type { Message } from '../../shared/chat';
export type Thread = { id: string; title: string; draft: string; messages: Message[]; createdAt: number; updatedAt: number };
export type Workspace = { threads: Thread[]; threadId: string | null; blankDraft: string };
export const emptyWorkspace = (): Workspace => ({ threads: [], threadId: null, blankDraft: '' });
export const MAX_BYTES = 10 * 1024 * 1024;
const providers = ['openai','gemini','anthropic','openrouter','nvidia','groq','deepseek','together','custom','ollama'];
const str = (v: unknown, max = 2000000): string => { if (typeof v !== 'string' || v.length > max) throw Error('Invalid text or size in conversation file.'); return v; };
const obj = (v: unknown): Record<string, any> => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw Error('Invalid conversation structure.'); return v; };
function message(raw: unknown): Message {
  const m = obj(raw);
  if (!['user','assistant'].includes(m.role) || !['queued','streaming','complete','cancelled','failed'].includes(m.state)) throw Error('Invalid message role or state.');
  const out: Message = { id: str(m.id, 200), role: m.role, text: str(m.text), state: m.state };
  if(m.images!==undefined){if(!Array.isArray(m.images)||m.images.length>2)throw Error('Invalid images');out.images=m.images.map(imageData);}
  if(m.attachmentNames!==undefined){if(!Array.isArray(m.attachmentNames)||m.attachmentNames.length>4)throw Error('Invalid attachments');out.attachmentNames=m.attachmentNames.map((v:unknown)=>str(v,200));}
  if(m.features!==undefined){const f=obj(m.features);if(Object.values(f).some(v=>typeof v!=='boolean'))throw Error('Invalid features');out.features={think:f.think,search:f.search};}
  if(m.sources!==undefined){if(!Array.isArray(m.sources))throw Error('Invalid sources');out.sources=sourceLinks(m.sources.map((s:unknown)=>({type:'url_citation',url_citation:s})));}
  if (m.model !== undefined) out.model = str(m.model, 500);
  if (m.profileId !== undefined) out.profileId = str(m.profileId, 200);
  if (m.error !== undefined) out.error = str(m.error, 100);
  if (m.context !== undefined) {
    if (!Array.isArray(m.context) || m.context.length > 2000) throw Error('Invalid retry context.');
    out.context = m.context.map((v: unknown) => { const c = obj(v); if (!['user','assistant'].includes(c.role)) throw Error('Invalid context role.'); if(c.images!==undefined&&(!Array.isArray(c.images)||c.images.length>2||c.role!=='user'))throw Error('Invalid context images.'); return {role:c.role,content:str(c.content),...(c.images!==undefined?{images:c.images.map(imageData)}:{})}; });
  }
  if (m.provenance !== undefined) {
    const p = obj(m.provenance);
    const u = new URL(str(p.baseUrl, 2000));
    if (!providers.includes(p.provider) || (p.provider === 'ollama' ? u.href !== 'http://127.0.0.1:11435/' : u.protocol !== 'https:') || u.username || u.password || u.search || u.hash || !Number.isSafeInteger(p.revision) || p.revision < 0) throw Error('Invalid provider provenance.');
    out.provenance = {provider:p.provider,profileId:str(p.profileId,200),profileName:str(p.profileName,200),baseUrl:u.href.replace(/\/$/,''),modelId:str(p.modelId,500),revision:p.revision};
  }
  return out;
}
export function cleanThread(raw: unknown, legacy = false): Thread {
  const t = obj(raw);
  if (!Array.isArray(t.messages) || t.messages.length > 2000) throw Error('Too many or invalid messages.');
  const createdAt = legacy && t.createdAt === undefined ? Date.now() : t.createdAt;
  const updatedAt = legacy && t.updatedAt === undefined ? createdAt : t.updatedAt;
  if (![createdAt,updatedAt].every(v => Number.isSafeInteger(v) && v >= 0 && v <= 8640000000000000)) throw Error('Invalid conversation date.');
  const messages = t.messages.map(message);
  if (new Set(messages.map(m=>m.id)).size !== messages.length) throw Error('Duplicate message IDs.');
  return {id:str(t.id,200),title:str(t.title,200),draft:str(t.draft ?? '',10000),messages,createdAt,updatedAt};
}
export function cleanWorkspace(raw: unknown, legacy = false): Workspace {
  const w = obj(raw);
  if (!Array.isArray(w.threads) || w.threads.length > 1000) throw Error('Too many or invalid conversations.');
  const threads = w.threads.map((t: unknown) => cleanThread(t,legacy));
  if (new Set(threads.map(t=>t.id)).size !== threads.length) throw Error('Duplicate conversation IDs.');
  return {threads,threadId:threads.some(t=>t.id === w.threadId)?w.threadId:null,blankDraft:str(w.blankDraft ?? '',10000)};
}
export function recover(w: Workspace): Workspace {
  return {...w,threads:w.threads.map(t=>({...t,messages:t.messages.map(m=>['queued','streaming'].includes(m.state)?{...m,state:'failed',error:'disconnected'}:m)}))};
}
export function exportHistory(w: Workspace): string {
  const text = JSON.stringify({format:'multi-model-chat',version:2,workspace:cleanWorkspace(w)},null,2);
  if (new TextEncoder().encode(text).length > MAX_BYTES) throw Error('Export exceeds 10 MB. Export a single conversation instead.');
  return text;
}
export function importHistory(text: string): Workspace {
  if (new TextEncoder().encode(text).length > MAX_BYTES) throw Error('Import exceeds the 10 MB limit.');
  let data; try { data = obj(JSON.parse(text)); } catch { throw Error('Choose a valid JSON conversation export.'); }
  if (data.format !== 'multi-model-chat' || ![1,2].includes(data.version)) throw Error('Unsupported export format or schema version.');
  return recover(cleanWorkspace(data.workspace,data.version===1));
}
export function mergeImport(current: Workspace, imported: Workspace): Workspace {
  const threads = imported.threads.map(t=>({...t,id:crypto.randomUUID(),messages:t.messages.map(m=>({...m,id:crypto.randomUUID()}))}));
  // Keep an imported welcome draft as its own conversation, without replacing current drafts.
  if (imported.blankDraft) threads.push({id:crypto.randomUUID(),title:'Imported draft',draft:imported.blankDraft,messages:[],createdAt:Date.now(),updatedAt:Date.now()});
  return cleanWorkspace({...current,threads:[...current.threads,...threads]});
}
export function historyGroups(threads: Thread[], query: string, now = new Date()): [string,Thread[]][] {
  const midnight = new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
  const yesterday = new Date(now.getFullYear(),now.getMonth(),now.getDate()-1).getTime();
  const week = new Date(now.getFullYear(),now.getMonth(),now.getDate()-7).getTime();
  const groups = new Map<string,Thread[]>();
  for (const t of [...threads].sort((a,b)=>b.updatedAt-a.updatedAt)) {
    if (!(t.title+' '+t.draft+' '+t.messages.map(m=>m.text).join(' ')).toLowerCase().includes(query.trim().toLowerCase())) continue;
    const name = t.updatedAt >= midnight ? 'Today' : t.updatedAt >= yesterday ? 'Yesterday' : t.updatedAt >= week ? 'Previous 7 days' : 'Earlier';
    groups.set(name,[...(groups.get(name)??[]),t]);
  }
  return [...groups];
}
export class HistoryStore {
  private factory: IDBFactory; private name: string; private revision = 0;
  constructor(factory: IDBFactory, name = 'multi-model-chat-history') { this.factory=factory; this.name=name; }
  private open(): Promise<IDBDatabase> {
    return new Promise((resolve,reject)=>{
      const req = this.factory.open(this.name,2);
      let settled = false;
      const timer = setTimeout(()=>{settled=true;reject(Error('Local storage is busy. Close other app tabs and retry.'));},5000);
      req.onblocked = ()=>{clearTimeout(timer);settled=true;reject(Error('Close other app tabs, then retry storage.'));};
      req.onerror = ()=>{clearTimeout(timer);reject(Error('Cannot open local storage. Enable browser storage and retry.'));};
      req.onupgradeneeded = ()=>{
        const db = req.result;
        if (!db.objectStoreNames.contains('workspace')) db.createObjectStore('workspace');
        // Version 1 used individual thread records. Keep that store intact as a backup.
        if (db.objectStoreNames.contains('threads')) {
          const read = req.transaction!.objectStore('threads').getAll();
          read.onsuccess = ()=>{try { req.transaction!.objectStore('workspace').put(cleanWorkspace({threads:read.result,threadId:null,blankDraft:''},true),'current'); } catch {req.transaction!.abort();}};
        }
      };
      req.onsuccess = ()=>{clearTimeout(timer);if(settled){req.result.close();return;}req.result.onversionchange=()=>req.result.close();resolve(req.result);};
    });
  }
  async load(): Promise<Workspace> {
    const db = await this.open();
    try { return await new Promise((resolve,reject)=>{
      const tx=db.transaction('workspace','readonly'); const req=tx.objectStore('workspace').get('current');
      tx.oncomplete=()=>{try{this.revision=req.result?._revision??0;resolve(req.result?recover(cleanWorkspace(req.result)):emptyWorkspace());}catch{reject(Error('Saved data could not be read. It has not been overwritten. Retry or export your current session.'));}};
      tx.onabort=()=>reject(Error('Could not read local history. Retry storage.'));
    }); } finally {db.close();}
  }
  async save(w: Workspace): Promise<void> {
    const data = cleanWorkspace(w); const db=await this.open();
    try {await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('workspace','readwrite'), os=tx.objectStore('workspace');
      let conflict=false; const read=os.get('current');
      read.onsuccess=()=>{if((read.result?._revision??0)!==this.revision){conflict=true;tx.abort();return;}os.put({...data,_revision:this.revision+1},'current');};
      tx.oncomplete=()=>{this.revision++;resolve();};tx.onabort=()=>reject(Error(conflict?'Another tab changed history. Export this session, close other tabs, then reload and import your backup. Nothing was overwritten.':'History was not saved. Browser storage may be full or unavailable. Export a backup, free space, and retry.'));
    });} finally {db.close();}
  }
}
