import { useState } from 'react';
import { exportHistory, importHistory, MAX_BYTES, type Workspace } from '../storage/history';
export function downloadHistory(workspace: Workspace) {
  const blob = new Blob([exportHistory(workspace)],{type:'application/json'});
  const url=URL.createObjectURL(blob), a=document.createElement('a');
  a.href=url;a.download='multi-model-conversations.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export default function DataControls({workspace,onImport,disabled}:{workspace:Workspace;onImport:(w:Workspace)=>void;disabled:boolean}) {
  const [status,setStatus]=useState('');
  return <section className="data-controls"><h2>History on this device</h2><p>Conversations and drafts are saved in this browser using IndexedDB. There is no cloud sync. Clearing site data removes them; export regular backups. Anyone using this browser profile can read them.</p><p>Exports contain chat text, drafts, dates, and provider/model provenance. Provider profiles and credentials are excluded. Do not put secrets in chat text.</p><button className="secondary-button" onClick={()=>{try{downloadHistory(workspace);setStatus('Backup downloaded.');}catch(e){setStatus((e as Error).message);}}}>Export all conversations</button><label className="import-control">Import conversation backup (JSON, up to 10 MB)<input type="file" accept=".json,application/json" disabled={disabled} onChange={async e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;try{if(file.size>MAX_BYTES)throw Error('Import exceeds the 10 MB limit.');const w=importHistory(await file.text());if(window.confirm(`Add ${w.threads.length} conversations${w.blankDraft?' and a draft':''}? Existing history will be kept. Imported content is untrusted; review it before sending to a provider.`)){onImport(w);setStatus('Imported as new conversations. Existing history was kept.');}}catch(err){setStatus((err as Error).message);}}}/></label><p role="status">{status}</p></section>;
}
