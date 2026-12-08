export async function microphonePermission(devices:Pick<MediaDevices,'getUserMedia'>):Promise<void>{
 const stream=await devices.getUserMedia({audio:true});stream.getTracks().forEach(t=>t.stop());
}
export function voiceFailure(name:string){return name==='NotAllowedError'?'Microphone permission denied. Allow it in browser settings or type your message.':'Microphone unavailable. Check browser permissions and the input device.';}

export function voiceInputAvailable(supported:boolean,online:boolean,local:boolean){return supported&&online&&!local;}
