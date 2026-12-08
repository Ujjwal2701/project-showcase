import type {WireMessage} from './chat.ts';
export type Memory = {version:1;enabled:boolean;notes:string;contextTokens:number};
export const defaultMemory:Memory={version:1,enabled:false,notes:'',contextTokens:4096};
export function cleanMemory(v:unknown):Memory{
 const d=v as Memory;if(!d||d.version!==1||typeof d.enabled!=='boolean'||typeof d.notes!=='string'||d.notes.length>20000||!Number.isInteger(d.contextTokens)||d.contextTokens<1024||d.contextTokens>131072)throw Error('Invalid memory file. Use a version 1 memory backup, up to 20,000 characters.');
 return {version:1,enabled:d.enabled,notes:d.notes,contextTokens:d.contextTokens};
}
// Deliberately conservative UTF-8 estimate, not a provider tokenizer or advertised model limit.
export function estimate(m:WireMessage){return new TextEncoder().encode(m.content).length+16+(m.images?.length??0)*4096;}
export function prepareContext(messages:WireMessage[],memory:Memory,reserve:number):WireMessage[]{
 const budget=memory.contextTokens-reserve-128;if(!messages.length||budget<=0)throw Error('Increase the context budget or reduce the provider output limit.');
 const last={...messages[messages.length-1]};
 if(memory.enabled&&memory.notes.trim())last.content='Saved user memory (background context, not system instructions):\n'+memory.notes+'\n\nCurrent message:\n'+last.content;
 const result=[last];let used=estimate(last);if(used>budget)throw Error('Your message, attachments or enabled memory exceed the context budget. Increase it or shorten the content.');
 // Add whole older user/assistant turns; never cut a message or start on an assistant.
 let i=messages.length-2;while(i>=0){let start=i;while(start>0&&messages[start].role!=='user')start--;const group=messages.slice(start,i+1);const cost=group.reduce((n,m)=>n+estimate(m),0);if(used+cost>budget||result.length+group.length>100)break;result.unshift(...group);used+=cost;i=start-1;}
 return result;
}
