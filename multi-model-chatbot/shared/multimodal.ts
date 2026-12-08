import {ChatError, type Profile, type WireMessage} from './chat.ts';
import {capabilities,providerOf} from './registry.ts';
export function groqReasoning(p:Profile){return providerOf(p)==='groq'&&['openai/gpt-oss-20b','openai/gpt-oss-120b'].includes(p.modelId);}
export function supportsThink(p:Profile){return groqReasoning(p)||(providerOf(p)==='openai'&&['low','medium','high'].includes(capabilities(p).reasoning??''));}
export function supportsSearch(p:Profile){return groqReasoning(p)||(providerOf(p)==='openrouter'&&Boolean(capabilities(p).search));}
export type Features = {think?:boolean;search?:boolean};
export function imageData(value: unknown): string {
 if(typeof value!=='string'||value.length>2800000)throw new ChatError('invalid_attachment');
 const m=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
 if(!m||m[2].length%4)throw new ChatError('invalid_attachment');
 let bytes:string;try{bytes=atob(m[2].slice(0,32));}catch{throw new ChatError('invalid_attachment');}
 if(!(m[1]==='png'&&bytes.startsWith('\x89PNG\r\n\x1a\n')||m[1]==='jpeg'&&bytes.startsWith('\xff\xd8\xff')||m[1]==='webp'&&bytes.startsWith('RIFF')&&bytes.slice(8,12)==='WEBP'))throw new ChatError('invalid_attachment');
 return value;
}
export function validateFeatures(profile:Profile,messages:WireMessage[],features:Features={}) {
 if(!features||typeof features!=='object'||Array.isArray(features)||Object.keys(features).some(k=>!['think','search'].includes(k)))throw new ChatError('invalid_request');
 const caps=capabilities(profile),provider=providerOf(profile);let total=0,count=0;
 for(const m of messages){if(m.images!==undefined){if(m.role!=='user'||!Array.isArray(m.images)||m.images.length>2)throw new ChatError('invalid_attachment');for(const image of m.images){total+=imageData(image).length;count++;}}}
 if(total>4200000||count>2)throw new ChatError('attachment_limit');
 if(count&&(!caps.images||!['openai','openrouter'].includes(provider)))throw new ChatError('unsupported_attachment');
 if(features.think&&!supportsThink(profile))throw new ChatError('unsupported_reasoning');
 if(features.search&&!supportsSearch(profile))throw new ChatError('unsupported_search');
 if(Object.values(features).some(v=>typeof v!=='boolean'))throw new ChatError('invalid_request');
}
export function multimodalPayload(profile:Profile,messages:WireMessage[],features:Features={}) {
 validateFeatures(profile,messages,features);
 return {messages:messages.map(m=>({role:m.role,content:m.images?.length?[{type:'text',text:m.content},...m.images.map(url=>({type:'image_url',image_url:{url}}))]:m.content})),
 ...(groqReasoning(profile)?{include_reasoning:false,reasoning_effort:features.think?'high':'medium',...(features.search?{tools:[{type:'browser_search'}],tool_choice:'required'}:{})}:features.think?{reasoning_effort:capabilities(profile).reasoning}:{reasoning_effort:undefined}),
 ...(providerOf(profile)==='openrouter'?{plugins:[features.search?{id:'web',engine:'exa',max_results:3}:{id:'web',enabled:false}]}:{})};
}
export function sourceLinks(annotations:unknown): {url:string;title:string}[] {
 if(!Array.isArray(annotations))return [];
 return annotations.slice(0,30).flatMap(a=>{const c=a?.url_citation;if(a?.type!=='url_citation'||typeof c?.url!=='string'||c.url.length>2048)return [];try{const u=new URL(c.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password)return [];}catch{return [];}return [{url:c.url,title:typeof c.title==='string'?c.title.slice(0,200):c.url}];});
}
