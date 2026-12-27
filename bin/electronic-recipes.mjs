#!/usr/bin/env node
const [major, minor] = process.versions.node.split('.').map(Number);
if (![22, 24].includes(major) || (major === 22 && minor < 16)) {
  console.error('Node 22.16+ or Node 24 LTS is required. No tools were installed.');
  process.stdout.write(JSON.stringify({schema:'electronic-recipes.cli',version:1,ok:false,command:'bootstrap',error:{code:'NODE_VERSION',message:'Use an explicitly provisioned Node 22.16+ or 24 LTS runtime.'}})+'\n');
  process.exitCode=3;
} else {
  try {const {main}=await import('../dist/interfaces/cli/main.js');await main(process.argv.slice(2));}
  catch(error) {console.error(error.message);process.stdout.write(JSON.stringify({schema:'electronic-recipes.cli',version:1,ok:false,command:'bootstrap',error:{code:'BUILD_MISSING',message:'Runtime files missing or invalid. Run npm ci and npm run build in a development checkout.'}})+'\n');process.exitCode=3;}
}
