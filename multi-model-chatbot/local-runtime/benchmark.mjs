import os from 'node:os';
import {localChat} from './ollama.mjs';
const model=process.argv[2];if(!model){console.error('Usage: node benchmark.mjs EXACT_INSTALLED_MODEL');process.exit(1);}
const start=performance.now();let first=null,metrics=null,chars=0;
try{for await(const e of localChat(model,[{role:'user',content:'In three sentences, explain why the sky looks blue.'}],AbortSignal.timeout(120000))){if(e.type==='delta'){first??=performance.now()-start;chars+=e.text.length;}if(e.type==='complete')metrics=e.metrics;}
console.log(JSON.stringify({model,platform:os.platform(),cpu:os.cpus()[0]?.model,logicalCpus:os.cpus().length,totalMemoryBytes:os.totalmem(),freeMemoryBytes:os.freemem(),wallMs:performance.now()-start,firstOutputMs:first,characters:chars,...metrics,tokensPerSecond:metrics?.generationNs>0?metrics.tokens/(metrics.generationNs/1e9):null,externalNetworkDisabled:'must be verified by operator',peakMemory:'not measured'},null,2));}catch(e){console.log(JSON.stringify({model,status:'failed',code:e.code??(e.name==='TypeError'?'local_unavailable':e.name),wallMs:performance.now()-start}));process.exitCode=1;}
