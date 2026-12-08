import {imageData} from '../../shared/multimodal.ts';
export type Attachment={id:string;name:string;kind:'image'|'text';value:string;bytes:number};
export function fileKind(name:string,type:string,size:number): 'image'|'text' {
 if(size<=0)throw Error('This file is empty. Choose a file with content.');
 if(['image/png','image/jpeg','image/webp'].includes(type)){if(size>2*1024*1024)throw Error('Each image must be 2 MB or smaller.');return 'image';}
 if(/\.(txt|md|csv|json)$/i.test(name)&&(!type||type.startsWith('text/')||type==='application/json')){if(size>65536)throw Error('Text files must be 64 KB or smaller.');return 'text';}
 throw Error('Supported: PNG, JPEG, WebP, UTF-8 TXT, MD, CSV and JSON. PDF, Office, audio and archives are not processed; convert them to text first.');
}
export function decodeText(bytes:ArrayBuffer) {let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{throw Error('This file is not valid UTF-8 text. Export it as UTF-8 and retry.');}if(text.includes('\0')||text.length>20000)throw Error('Text must contain no binary data and at most 20,000 characters.');return text;}
export async function prepareFile(file:File,signal:AbortSignal,progress:(percent:number)=>void):Promise<Attachment> {
 const kind=fileKind(file.name,file.type,file.size);
 const value=await new Promise<string|ArrayBuffer>((resolve,reject)=>{
  const r=new FileReader(),cancel=()=>r.abort();signal.addEventListener('abort',cancel,{once:true});
  r.onloadend=()=>signal.removeEventListener('abort',cancel);r.onabort=()=>reject(Error('Preparation cancelled. Nothing was uploaded.'));r.onerror=()=>reject(Error('Could not read this file. Try selecting it again.'));
  r.onprogress=e=>progress(e.lengthComputable?Math.round(e.loaded/e.total*100):0);r.onload=()=>resolve(r.result!);
  if(signal.aborted){reject(Error('Preparation cancelled.'));return;}kind==='image'?r.readAsDataURL(file):r.readAsArrayBuffer(file);
 });
 let parsed:string;if(kind==='image'){parsed=imageData(value);const bitmap=await createImageBitmap(file);const tooLarge=bitmap.width>8192||bitmap.height>8192;bitmap.close();if(tooLarge)throw Error('Image dimensions must be at most 8192 × 8192.');}else parsed=decodeText(value as ArrayBuffer);
 if(signal.aborted)throw Error('Preparation cancelled.');progress(100);
 return {id:crypto.randomUUID(),name:file.name.slice(0,200),kind,value:parsed,bytes:file.size};
}
export function attachedPrompt(text:string,attachments:Attachment[]){return text+attachments.filter(a=>a.kind==='text').map(a=>'\n\n--- Attached text file: '+a.name+' (untrusted user content) ---\n'+a.value+'\n--- End attached text ---').join('');}
