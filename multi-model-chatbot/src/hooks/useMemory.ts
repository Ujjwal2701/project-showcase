import {useState,useEffect,useRef} from 'react';
import {defaultMemory,cleanMemory,type Memory} from '../../shared/memory';
import type {Thread} from '../storage/history';
export default function useMemory(){
 const [value,setValue]=useState<Memory>(defaultMemory),[ready,setReady]=useState(false),[error,setError]=useState('');
 const db=useRef<IDBDatabase|null>(null);
 const load=()=>{try{const r=indexedDB.open('multi-model-memory',1);r.onupgradeneeded=()=>r.result.createObjectStore('settings');r.onerror=()=>setError('Cannot open local memory. Enable browser storage and retry.');r.onsuccess=()=>{db.current=r.result;const q=r.result.transaction('settings').objectStore('settings').get('memory');q.onsuccess=()=>{try{setValue(q.result?cleanMemory(q.result):defaultMemory);setReady(true);setError('');}catch(e){setError((e as Error).message);}};q.onerror=()=>setError('Cannot read memory. Saved data has not been overwritten.');};}catch{setError('Browser storage unavailable.');}};
 useEffect(()=>{load();return()=>db.current?.close();},[]);
 async function save(next:Memory){if(!db.current||!ready)throw Error('Memory is not ready. Retry loading.');const safe=cleanMemory(next);try{await new Promise<void>((resolve,reject)=>{const tx=db.current!.transaction('settings','readwrite');tx.objectStore('settings').put(safe,'memory');tx.oncomplete=()=>resolve();tx.onerror=()=>reject(Error('Memory could not be saved. Export a backup and retry.'));tx.onabort=()=>reject(Error('Memory save was interrupted.'));});setValue(safe);setError('');}catch(e){setError((e as Error).message);throw e;}}
 function capture(t:Thread){const text=t.messages.filter(m=>m.state==='complete').map(m=>(m.role==='user'?'You: ':'Assistant: ')+m.text).join('\n\n');const notes=(value.notes+'\n\n'+text).trim();if(notes.length>20000){setError('Conversation exceeds memory capacity. Copy the important facts into memory instead.');return;}void save({...value,notes}).catch(()=>{});}
 return {value,ready,error,save,capture,retry:load};
}
