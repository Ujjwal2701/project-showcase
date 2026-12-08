import { execFileSync } from 'node:child_process';
import { mkdirSync,copyFileSync } from 'node:fs';
execFileSync(process.execPath,['node_modules/vite/bin/vite.js','build','--config','vite.local.config.ts'],{stdio:'inherit'});
mkdirSync('public',{recursive:true});
copyFileSync('docs/LOCAL-SETUP.md','local-runtime/README.md');
execFileSync('python3',['-c',`import zipfile,pathlib
root=pathlib.Path('local-runtime')
with zipfile.ZipFile('public/local-companion.zip','w',zipfile.ZIP_DEFLATED) as z:
 for f in root.rglob('*'):
  if f.is_file(): z.write(f,str(pathlib.Path('multi-model-local')/f.relative_to(root)))
`],{stdio:'inherit'});
