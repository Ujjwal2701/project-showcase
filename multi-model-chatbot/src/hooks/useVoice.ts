import {microphonePermission,voiceFailure,voiceInputAvailable} from "../multimodal/voice";
import {useState,useEffect,useRef} from 'react';
import {LOCAL_MODE} from '../localMode';
export default function useVoice(online:boolean,onText:(text:string)=>void){
 const [supported,setSupported]=useState(false),[output,setOutput]=useState(false),[active,setActive]=useState(false),[status,setStatus]=useState('');
 const recognition=useRef<any>(null),permission=useRef(0),callback=useRef(onText),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);callback.current=onText;
 const stop=()=>{permission.current++;recognition.current?.abort();recognition.current=null;clearTimeout(timer.current);window.speechSynthesis?.cancel();setActive(false);};
 useEffect(()=>{setSupported(Boolean((window as any).SpeechRecognition||(window as any).webkitSpeechRecognition));const refresh=()=>setOutput(Boolean(window.speechSynthesis?.getVoices().some(v=>v.localService)));refresh();window.speechSynthesis?.addEventListener('voiceschanged',refresh);return()=>{stop();window.speechSynthesis?.removeEventListener('voiceschanged',refresh);};},[]);
 useEffect(()=>{if(!online){stop();setStatus('Cloud voice input disabled offline.');}},[online]);
 const start=async()=>{
  if(LOCAL_MODE||!online||!supported)return;
  if(!window.confirm('Start microphone transcription? Your browser may send audio to its speech service for cloud processing. The transcript is added to your draft only; it is not sent to the chat provider until you press Send.'))return;
  const ticket=++permission.current;setActive(true);setStatus('Waiting for microphone permission…');
  try{
   await microphonePermission(navigator.mediaDevices);if(ticket!==permission.current)return;
   const C=(window as any).SpeechRecognition||(window as any).webkitSpeechRecognition;const r=new C();recognition.current=r;r.continuous=false;r.interimResults=false;r.lang=navigator.language||'en-US';
   r.onresult=(e:any)=>{if(ticket!==permission.current)return;const text=Array.from(e.results as any).map((x:any)=>x[0].transcript).join(' ');callback.current(text);setStatus('Transcript added to draft. Review before sending.');};
   r.onerror=(e:any)=>setStatus(['not-allowed','service-not-allowed'].includes(e.error)?'Microphone or speech permission denied. Allow it in browser settings and retry, or type your message.':e.error==='no-speech'?'No speech detected. Retry or type your message.':'Speech service unavailable. Check connectivity or type your message.');
   r.onend=()=>{if(recognition.current===r)recognition.current=null;clearTimeout(timer.current);setActive(false);};r.start();setStatus('Listening. Stop voice cancels microphone input.');timer.current=setTimeout(()=>{stop();setStatus('Voice stopped after 60 seconds.');},60000);
  }catch(e){setActive(false);setStatus(voiceFailure((e as Error).name));}
 };
 const speak=(text:string)=>{const voice=window.speechSynthesis?.getVoices().find(v=>v.localService);if(!voice){setStatus('No on-device speech voice is installed. Install a system voice and retry.');return;}stop();const u=new SpeechSynthesisUtterance(text.slice(0,20000));u.voice=voice;u.onend=()=>setActive(false);u.onerror=()=>{setActive(false);setStatus('Speech output failed. Try another system voice.');};setActive(true);setStatus('Reading aloud using an on-device voice. Stop voice mutes playback.');window.speechSynthesis.speak(u);};
 return {start,stop,speak,active,status,inputAvailable:voiceInputAvailable(supported,online,LOCAL_MODE),outputAvailable:output};
}
