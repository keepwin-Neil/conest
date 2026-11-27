import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import {fileURLToPath} from 'node:url';import assert from 'node:assert/strict';import {spawn} from 'node:child_process';
import {BiliPublisher} from '../core/bili-publish.mjs';
import {createBiliPublishAdapter} from '../desktop/bili-publish.mjs';
import {MANUAL_RESOURCE_POLICY} from '../core/budget.mjs';
import {testStore,confirmation} from './bili-publish-fixture.mjs';
import {startPublishTestSite,localPublishRequest,fakeCookies} from './bili-publish-fixture-https.mjs';
const script=fileURLToPath(import.meta.url),report=fileURLToPath(new URL('../reports/bili-publish-20261104/',import.meta.url));
function assemble(f,port){
 const live={...f.context,mode:'watch',who:'101',challenge:false};
 const ses={cookies:{get:async()=>fakeCookies(live.who)}},wc={session:ses,isDestroyed:()=>false,isLoadingMainFrame:()=>false,
  getURL:()=>`https://www.bilibili.com/video/${live.bvid}/?p=${live.part}`,executeJavaScriptInIsolatedWorld:async()=>!live.challenge};
 const entry={win:{webContents:wc},ses,mode:'watch'};
 const windows={verifyClipForPublish:async()=>!live.witnessInvalid,assertCurrent(args){if(['roleId','windowId','epoch'].some(k=>args[k]!==live[k]))throw Error('stale');return entry;}};
 let change=null;const request=localPublishRequest(port,()=>{if(change){change();change=null;}});
 return {live,api:new BiliPublisher(f.studio,createBiliPublishAdapter(windows,()=>({...live}),request)),atWire(fn){change=fn;}};
}
if(process.argv[2]==='--worker'){
 const [directory,port,marker]=process.argv.slice(3),f=testStore(directory),{api}=assemble(f,Number(port));
 const p=await api.prepare({...f.dm,text:'子进程用已确认文字'});fs.writeFileSync(marker,JSON.stringify({id:p.id,roleId:p.roleId}));
 await api.confirm(confirmation(p));process.exit(12);
}
async function run(){
 fs.mkdirSync(report,{recursive:true});const site=await startPublishTestSite(),trial=fs.mkdtempSync(path.join(os.tmpdir(),'publish-wire-'));
 const f=testStore(path.join(trial,'main')),{api,live,atWire}=assemble(f,site.port),results=[];
 let reopened;
 try{
  for(const secret of fakeCookies().filter(c=>c.name!=='DedeUserID'))await assert.rejects(api.prepare({...f.comment,text:'不要发布 '+secret.value}),/凭据/);
  assert.equal(api.status({roleId:f.context.roleId}).items.length,0);assert.equal(site.posts.length,0);
  const c=await api.prepare(f.comment);assert.equal(c.accountId,'101');assert.equal(c.aid,'70');assert.equal(c.cid,'702');assert.equal(site.posts.length,0);
  const confirmed=await api.confirm(confirmation(c));assert.equal(confirmed.state,'confirmed');assert.equal(confirmed.receiptId,'9000012345678901234');
  assert.equal((await api.confirm(confirmation(c))).state,'confirmed');assert.equal(site.posts.length,1);
  const d=await api.prepare(f.dm);assert.equal((await api.confirm(confirmation(d))).state,'confirmed');assert.equal(site.posts[1].atMs,3500);
  results.push({case:'credential text rejected before persistence, separate preview, direct TLS controlled endpoints',preConfirmPosts:0,confirmed:['comment','danmaku'],dmMs:3500});
  const p=()=>api.prepare({...f.comment,text:'本机待发 '+n++});let n=1;
  for(const mutation of ['challenge','witness','account','part','epoch']){
   const prepared=await p(),prior=site.posts.length;
   atWire(()=>{if(mutation==='challenge')live.challenge=true;if(mutation==='witness')live.witnessInvalid=true;if(mutation==='account')live.who='202';if(mutation==='part')live.part=3;if(mutation==='epoch')live.epoch++;});
   assert.equal((await api.confirm(confirmation(prepared))).state,'not_sent',mutation);assert.equal(site.posts.length,prior);
   Object.assign(live,{challenge:false,witnessInvalid:false,who:'101',part:2,epoch:7});
  }
  const changed=await p();site.state.metadataCid='799';assert.equal((await api.confirm(confirmation(changed))).state,'not_sent');site.state.metadataCid='702';assert.equal(site.posts.length,2);
  for(const [key,value,reset] of [['metadataCid','799','702'],['metadataAid','88','70']]){
   const prepared=await p(),before=site.arrivals.length;atWire(()=>{site.state[key]=value;});
   const result=await api.confirm(confirmation(prepared));assert.equal(site.arrivals.length,before,'changed '+key+' after TLS ready');assert.equal(result.state,'not_sent');site.state[key]=reset;
  }
  results.push({case:'after POST TLS ready: changed proof/challenge/account/part/epoch or authoritative aid/cid',additionalPosts:0,metadataReplacements:['aid','cid'],actualServerArrivals:site.arrivals.length});
  const noBudget=await p(),budget=structuredClone(MANUAL_RESOURCE_POLICY);budget.limits.request.tools=0;f.studio.db.runtime.budget.save(budget);
  assert.equal((await api.confirm(confirmation(noBudget))).reason,'BUDGET_BLOCKED');assert.equal(site.posts.length,2);f.studio.db.runtime.budget.save(MANUAL_RESOURCE_POLICY);
  for(const kind of ['comment','danmaku']){
   site.state.response='mismatch';const record=await api.prepare({...f[kind==='comment'?'comment':'dm'],text:'异目标回执 '+kind});
   assert.equal((await api.confirm(confirmation(record))).state,'unknown');await assert.rejects(api.prepare({...f[kind==='comment'?'comment':'dm'],text:'异目标回执 '+kind}),/重复/);
  }
  site.state.response='challenge';assert.equal((await api.confirm(confirmation(await p()))).state,'unknown');
  site.state.response='rejected';assert.equal((await api.confirm(confirmation(await p()))).state,'rejected');
  const ledger=f.studio.db.runtime.budget.snapshot(f.context.roleId);assert.equal(ledger.role.tools,site.posts.length);assert.equal(ledger.role.requests,0);assert.equal(ledger.unknownReservations,3);
  assert.equal(f.studio.db.db.prepare('SELECT COUNT(*) n FROM outbox_parts').get().n,0);
  const dump=JSON.stringify(f.studio.db.db.prepare("SELECT * FROM settings WHERE key GLOB 'bili.publish.*'").all())+JSON.stringify(f.studio.db.runtime.list());
  for(const secret of fakeCookies().filter(c=>c.name!=='DedeUserID'))assert(!dump.includes(secret.value));
  results.push({case:'wire methods, authoritative receipts and resource ledger',roleTools:ledger.role.tools,modelRequests:0,unknownReservations:3,missingOrWrongReceipt:'unknown',explicitBadCsrf:'rejected',zeroBudgetPosts:0});
  const marker=path.join(trial,'child.json'),dir=path.join(trial,'killed');site.state.response='hold';
  let hit;const entered=new Promise(r=>hit=r);site.state.onPost=hit;let deadline;
  const child=spawn(process.execPath,[script,'--worker',dir,String(site.port),marker],{cwd:path.dirname(script),env:process.env,windowsHide:true,stdio:['ignore','ignore','pipe']});
  let errors='';child.stderr.on('data',b=>errors+=b);const end=new Promise((resolve,reject)=>{child.once('exit',(code,signal)=>resolve({code,signal}));child.once('error',reject);});
  try{await Promise.race([entered,end.then(()=>{throw Error('worker exited early: '+errors);}),new Promise((_,reject)=>deadline=setTimeout(()=>reject(Error('worker did not reach fake site')),15000))]);}finally{clearTimeout(deadline);}
  assert(child.kill('SIGKILL'));await end;const old=JSON.parse(fs.readFileSync(marker));
  const before=site.posts.length;site.state.response='ok';site.state.onPost=null;
  reopened=testStore(dir);const restored=assemble(reopened,site.port),after=restored.api.status({roleId:old.roleId}).items[0];
  assert.equal(after.id,old.id);assert.equal(after.state,'unknown');assert.equal(reopened.studio.db.runtime.attempt(after.attemptId).state,'unknown');
  const reserved=reopened.studio.db.runtime.budget.snapshot(old.roleId);assert.equal(reserved.role.tools,1);assert.equal(reserved.unknownReservations,1);
  reopened.advance(2*86400000);await assert.rejects(restored.api.prepare({...reopened.dm,text:'子进程用已确认文字'}),/重复/);assert.equal(site.posts.length,before);
  results.push({case:'real process terminated after fake server received the public operation',state:'unknown',budgetAfterReopen:1,heldReservation:1,additionalPostsAfterTwoDays:0});
  assert(!site.state.error,site.state.error);fs.writeFileSync(path.join(report,'https-'+(process.versions.electron?'electron':'node')+'.json'),JSON.stringify({results,loopbackPosts:site.posts.length,realPlatformPosts:0,realQQ:0,realModels:0},null,2));console.log(JSON.stringify(results));
 }finally{reopened?.close();f.close();await site.close();}
}
await run();
