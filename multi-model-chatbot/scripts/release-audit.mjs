import {readFileSync,readdirSync,statSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
const tracked=execFileSync('git',['ls-files'],{encoding:'utf8'}).trim().split('\n');
let findings=0;
for(const path of tracked){
 if(!/\.(ts|tsx|js|mjs|json|md|example|sql)$/.test(path))continue;
 const text=readFileSync(path,'utf8');
 if(/(?:sk-(?:proj-|ant-)?|nvapi-)[A-Za-z0-9_-]{30,}/.test(text)||/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)){findings++;console.log('Credential-shaped value requires review in '+path+' (value redacted)');}
}
function files(path){return readdirSync(path).flatMap(n=>{const p=path+'/'+n;return statSync(p).isDirectory()?files(p):[p]});}
const bundles=files('dist/client').filter(p=>/\.(js|html)$/.test(p));
for(const path of bundles){if(/PROVIDER_VAULT_KEY|function unseal\(|function seal\(/.test(readFileSync(path,'utf8'))){findings++;console.log('Server secret boundary marker found in client artifact '+path);}}
const linear=c=>(c/=255)<=.04045?c/12.92:((c+.055)/1.055)**2.4;
const luminance=h=>{const v=h.match(/[0-9a-f]{2}/gi).map(x=>linear(parseInt(x,16)));return .2126*v[0]+.7152*v[1]+.0722*v[2]};
for(const [label,fg,bg] of [['body','#efefef','#101010'],['muted on surface','#a0a0a0','#242424'],['focus on surface','#a3baff','#242424']]){const a=luminance(fg),b=luminance(bg);console.log(label+' contrast: '+((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2)+':1');}
console.log(JSON.stringify({trackedFiles:tracked.length,clientArtifacts:bundles.length,findings,scope:'Pattern scan and token contrast only; no certification or live-vault inspection'}));
if(findings)process.exitCode=1;
