import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {Store} from '../dist/adapters/store.js';
import {Service} from '../dist/application/service.js';
export const ROOT=path.resolve(import.meta.dirname,'..');
export const fixture=(name='battery-led')=>JSON.parse(fs.readFileSync(path.join(ROOT,'fixtures/recipes',name+'.json'),'utf8'));
export function stock(){const s=JSON.parse(fs.readFileSync(path.join(ROOT,'fixtures/demo-stock.json'),'utf8'));s.observedAt=new Date().toISOString();s.exportedAt=s.observedAt;return s;}
export const key=()=>randomUUID();
export function workspace(t,{demo=true}={}){const parent=fs.mkdtempSync(path.join(os.tmpdir(),'er-test-'));const profile=path.join(parent,'profile');const store=new Store(profile),service=new Service(store);let closed=false;t.after(()=>{if(!closed)store.close();fs.rmSync(parent,{recursive:true,force:true});});const w={store,service,profile,parent,mutate:(op,i,o={})=>service.execute(op,i,{key:key(),...o}),close:()=>{store.close();closed=true;}};if(demo)w.mutate('demo.load',{confirmed:true});return w;}
export function startProject(w){let p=w.mutate('project.plan',{recipeId:'battery-led',performer:'owner'}).project;p=w.mutate('project.start',{id:p.id,expectedRevision:p.revision}).project;return p;}
export function finishProject(w,{consent=true,parts=true}={}){let p=startProject(w);for(const s of p.recipe.steps)p=w.mutate('project.record',{id:p.id,expectedRevision:p.revision,kind:'step',stepId:s.id,state:'done',text:'Synthetic test observation.'}).project;if(parts)p=w.mutate('project.record',{id:p.id,expectedRevision:p.revision,kind:'parts',parts:w.service.execute('project.actual-template',{id:p.id}).parts}).project;return w.mutate('project.complete',{id:p.id,expectedRevision:p.revision,outcome:'success',reviewed:true,progressionConsent:consent});}
export function receipt(o){return{format:'electronic-recipes.exchange-receipt',version:1,id:key(),eventId:o.id,payloadHash:o.payloadHash,channel:o.channel,subject:o.subject,sourceRevision:o.sourceRevision,receiverId:o.payload.receiver,receiverRevision:'receiver-r1',status:'accepted',occurredAt:new Date().toISOString(),note:'Synthetic receiver fixture; not a live integration.'};}
function crc32(bytes){let c=0xffffffff;for(const v of bytes){c^=v;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
function chunk(type,data){const t=Buffer.from(type);const b=Buffer.alloc(12+data.length);b.writeUInt32BE(data.length);t.copy(b,4);data.copy(b,8);b.writeUInt32BE(crc32(Buffer.concat([t,data])),8+data.length);return b;}
export function png(metadata=false){const h=Buffer.alloc(13);h.writeUInt32BE(2,0);h.writeUInt32BE(2,4);h[8]=8;h[9]=2;const pixels=Buffer.from([0,22,116,86,255,255,255,0,255,255,255,22,116,86]);return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),...(metadata?[chunk('tEXt',Buffer.from('Comment\0private-test-metadata'))]:[]),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);}
