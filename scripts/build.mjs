import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const compiler=path.join(root,'node_modules/typescript/bin/tsc');
if(!fs.existsSync(compiler)){console.error('Build compiler missing. Runtime needs no installation; development requires the exact locked dependencies via npm ci.');process.exit(3);}
const result=spawnSync(process.execPath,[compiler,'--pretty','false'],{cwd:root,stdio:'inherit'});
if(result.status!==0)process.exit(result.status??1);
console.log(JSON.stringify({build:'PASS',compiler:JSON.parse(fs.readFileSync(path.join(root,'node_modules/typescript/package.json'))).version,output:'dist',runtimeDependencies:0}));
