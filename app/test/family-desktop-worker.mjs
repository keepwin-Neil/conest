import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {fileURLToPath,pathToFileURL} from 'node:url';import {app} from 'electron';
import {MANUAL_RESOURCE_POLICY} from '../core/budget.mjs';
const project=fileURLToPath(new URL('../',import.meta.url)),root=path.join(project,'reports/contact-20261107'),packaged=process.env.COHABIT_FAMILY_PACKAGED==='1',product=packaged?path.join(project,'release-contact-beta2/CohabitStudio-win32-x64/resources/app.asar'):project,phase=process.env.FAMILY_TRIAL_PHASE,profile=process.env.COHABIT_DATA_DIR;
assert(path.resolve(profile).startsWith(root+path.sep));app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND, EXCLUDE 127.0.0.1');
const calls=[],events=[],external=[],responses=['我想把窗台左边留给橘色杯垫。','橘色杯垫旁边，我加一枚松木夹。','有杯垫和松木夹就够了，我们按这个摆。'];let mode='setup',turn=0,pending=null,window,aborted=false;
const wait=ms=>new Promise(r=>setTimeout(r,ms));const until=async(fn,label)=>{const end=Date.now()+14000;while(Date.now()<end){const a=await fn();if(a)return a;await wait(40);}throw Error('等待失败 '+label);};
const api=http.createServer(async(req,res)=>{try{
 assert.equal(req.url,'/v1/chat/completions');let text='';for await(const c of req)text+=c;const payload=JSON.parse(text),m=payload.messages,tag=payload.model.replace('fixture-','');
 const trail=m.filter(x=>x.role!=='system').map(x=>typeof x.content==='string'?x.content:JSON.stringify(x.content)).join('\n');const round=mode,i=turn++;
 const allowed=JSON.parse((m[0].content.match(/代号：(\[[^\n]*?\])。/)||[])[1]||'[]').map(x=>x.code);
 const row={mode:round,role:tag,trail,allowed,prior1:trail.includes('橘色杯垫'),prior2:trail.includes('松木夹'),notebookIncluded:text.includes('月白陶杯')};calls.push(row);assert(!text.includes('LOCAL_MODE_CANARY_7'));
 let say,next=null;
 if(round==='stale-stop'){if(i===1)await new Promise(resolve=>{pending=resolve;});say=i?'不应进入客厅的迟到发言_97':responses[0];next=i?'fish':'dragon';}
 else if(round==='chain'||round==='budget'){say=responses[Math.min(i,2)];next=allowed[0]||null;}
 else if(round==='hold-stop'||round==='hold-interject'){await new Promise(resolve=>{pending=resolve;});say='不应进入客厅的迟到发言_97';}
 else if(round==='single'){say='纸牌就收进蓝盒，我说完了。';}
 else if(round==='new'){say='刚才的话题停住了，新话题只聊热茶。';}
 else throw Error('unexpected model request '+round);
 res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({say,next})}}],usage:{prompt_tokens:9,completion_tokens:3}}));
 }catch(e){console.error(e);res.destroy();}});
const realFetch=globalThis.fetch;globalThis.fetch=(url,opt)=>{const u=new URL(url);if(u.hostname!=='127.0.0.1'){external.push(u.hostname);throw Error('outside test');}return realFetch(url,opt);};
let ok=false;const writes=()=>fs.writeFileSync(path.join(root,(packaged?'living-packaged-':'living-source-')+phase+'.json'),JSON.stringify({phase,events,calls,external,ok},null,2));
async function review(w){
 window=w;const js=code=>w.webContents.executeJavaScript(code);
 const ipc=(action,args={})=>js('window.studio.invoke('+JSON.stringify(action)+','+JSON.stringify(args)+')');
 const invoke=async(a,args={})=>{const r=await ipc(a,args);assert(r.ok,r.error);return r.value;};
 const view=()=>invoke('family.view');
 const button=text=>until(()=>js('(()=>{const name='+JSON.stringify(text)+',b=[...document.querySelectorAll("#content button")].find(b=>!b.disabled&&(b.textContent===name||b.getAttribute("aria-label")===name));if(!b)return false;b.click();return true;})()'),text);
 const choose=(label,value)=>until(()=>js('(()=>{const s=document.querySelector('+JSON.stringify('select[aria-label="'+label+'"]')+');if(!s)return false;s.value='+JSON.stringify(value)+';s.dispatchEvent(new Event("change"));return true;})()'),label);
 async function send(value,{target='',limit='3',interrupt=false}={}){
  await until(()=>js('!!document.querySelector("textarea[aria-label=对客厅说点什么]")'),'composer');if(target!==null)await choose('谁先说',target);await choose('本轮最多',limit);
  await until(()=>js('(()=>{const t=document.querySelector("textarea[aria-label=对客厅说点什么]");if(!t)return false;t.value='+JSON.stringify(value)+';t.dispatchEvent(new Event("input",{bubbles:true}));return true;})()'),'composer ready');
  await button(interrupt?'插一句，换我说':'发送到客厅');
 }
 async function finish(base){return until(async()=>{const r=await view();return !r.busy&&r.posts.length>base?r:null;},'round complete');}
 const log=(name,facts)=>{events.push({name,...facts});writes();};
 async function saveScreen(name){
  for(let attempt=0;attempt<3;attempt++){
   await wait(200);
   try{fs.writeFileSync(path.join(root,(packaged?'packaged':'source')+'-'+name+'.png'),(await w.webContents.capturePage()).toPNG());return;}
   catch(error){if(!String(error.message).includes('UnknownVizError')||attempt===2)throw error;}
  }
 }
 try{
  await until(()=>js('!!document.querySelector(".family-roster")'),'family startup');assert.equal(new URL(w.webContents.getURL()).hash,'#family');
  const seats=await js('[...document.querySelectorAll(".family-person strong")].map(x=>x.textContent)');assert.deepEqual(seats,['你','GPT 妈妈','龙娘','大肥鱼']);
  if(phase!=='seed'){
   const r=await view();assert(!r.busy&&r.posts.some(x=>x.body.includes('纸牌')));assert(!r.posts.some(x=>x.body.includes('不应进入客厅')));
   const note=(await invoke('family.notes')).notes[0];assert.equal(note.version,4);assert.equal(note.status,'retracted');assert(!note.usable);
   const submit=await js('!!document.querySelector(".family-composer")');
   if(phase==='restore'){assert(r.isolated&&!submit);assert(!(await ipc('family.send',{content:'隔离副本',requestId:randomUUID(),mode:'preview',limit:1})).ok);}
   else{assert(!r.isolated&&submit);}
   await wait(700);assert.equal(calls.length,0);log('reopened actual main entry',{members:seats,historyRows:r.posts.length,isolated:r.isolated,composer:submit,automaticRequests:0});ok=true;return;
  }
  const initial=await view();assert.equal(initial.mode,'preview');assert.equal(initial.posts.length,0);assert(initial.members.every(m=>!m.ready));assert.equal((await invoke('snapshot')).accounts.length,0);
  log('blank ordinary profile opens four-seat room directly',{members:seats,mode:initial.mode,configuredModels:0,accounts:0,hasComposer:true});
  assert.deepEqual(await js('[...document.querySelectorAll(".home-person")].map(n=>n.dataset.roleId)'),initial.members.map(m=>m.id));
  const dragonId=initial.members.find(m=>m.key==='dragon').id;
  await js('document.querySelector('+JSON.stringify('.home-person[data-role-id="'+dragonId+'"]')+').click()');
  await until(()=>js('document.querySelector("select[aria-label=谁先说]")?.value==="dragon"'),'house selection');
  await button('和龙娘单独聊聊');await until(()=>js('!!document.querySelector("textarea[aria-label=聊天内容]")'),'private chat');
  assert.equal(await js('document.querySelector("#content .toolbar select").value'),dragonId);
  await js('document.querySelector("[data-view=family]").click()');await until(()=>js('document.querySelectorAll(".home-person").length===3'),'return to house');
  assert.equal(calls.length,0);assert.equal((await invoke('snapshot')).roles.length,3);
  w.setSize(920,650);await js('window.scrollTo(0,0)');await wait(180);
  await saveScreen('house-920');
  await button('收起小屋');await until(()=>js('!!document.querySelector(".home-room.compact")'),'collapsed house');
  await saveScreen('house-collapsed');
  await button('展开小屋');w.setSize(1240,840);
  log('house stable identity and private navigation',{roleId:dragonId,clickModelCalls:0,minWindow:[920,650],collapseRetainsMembers:true});
  const submitEditor=()=>js('document.querySelector("#editor-form button[type=submit]").click()');
  const noteText=async value=>{await until(()=>js('document.querySelector("#editor").open'),'note editor open');return js('(()=>{const t=document.querySelector("#editor-fields textarea");t.value='+JSON.stringify(value)+';t.dispatchEvent(new Event("input",{bubbles:true}));})()');};
  await button('＋ 记一件事');await noteText('我们的小家叫青禾。');await submitEditor();
  await until(async()=>!(await js('document.querySelector("#editor").open'))&&(await invoke('family.notes')).notes.length===1,'notebook saved');
  assert.equal(calls.length,0);const originalNote=(await invoke('family.notes')).notes[0];assert(originalNote.usable);
  await button('更正');await noteText('我们的小家叫青铃，门边有一只月白陶杯。');await submitEditor();
  await until(async()=>!(await js('document.querySelector("#editor").open'))&&(await invoke('family.notes')).notes[0].version===2,'notebook corrected');
  const savedNote=(await invoke('family.notes')).notes[0];assert(savedNote.usable);assert.notEqual(savedNote.shareId,originalNote.shareId);
  log('owner notebook without any model',{created:1,version:2,modelRequests:calls.length,content:savedNote.content});
  await button('更正');await noteText('这份旧草稿应该保留');
  await invoke('family.note.save',{id:savedNote.id,expectedVersionId:savedNote.versionId,content:'我们的小家叫青铃，门边有一只月白陶杯，旁边多一枚银铃。',binding:(await invoke('family.notes')).binding,requestId:randomUUID()});
  await submitEditor();await until(()=>js('!!document.querySelector("#editor-error").textContent'),'stale notebook edit rejected');
  assert.equal(await js('document.querySelector("#editor-fields textarea").value'),'这份旧草稿应该保留');
  await wait(700);
  await js('document.querySelector("#editor-close").click()');
  await button('查看来源');await until(()=>js('[...document.querySelectorAll("dialog[open] pre")].some(x=>x.textContent.includes("银铃"))'),'latest owner source visible');
  await js('[...document.querySelectorAll("dialog[open] button")].find(b=>b.textContent==="关闭").click()');
  await button('更正');await until(()=>js('document.querySelector("#editor").open'),'reopened current edit');
  assert.match(await js('document.querySelector("#editor-fields textarea").value'),/银铃/);
  await js('document.querySelector("#editor-close").click()');
  await until(()=>js('document.querySelector(".family-note")?.textContent.includes("银铃")'),'current notebook card');
  log('notebook source',{ownerSource:true,latestEditAfterConflict:true,latestCardAfterConflict:true});
  await send('窗边那盆薄荷冒了两片叶子，大家想给它取什么名字？ LOCAL_MODE_CANARY_7');let r=await finish(0);assert.equal(r.posts.length,4);assert.equal(calls.length,0);
  const speech=r.posts.slice(1);assert(speech.some(p=>/「.+?」/.test(p.body)));assert(speech.every(p=>!p.body.includes('先在窗边等一会儿')));assert.equal(new Set(speech.map(x=>x.actor)).size,3);log('free opening without picking a speaker',{conversation:r.posts.map(x=>[x.actorLabel,x.body]),models:0});
  const base=r.posts.length;await send('就摆在窗边吧，你先说一句。',{target:'dragon',limit:'1'});r=await finish(base);assert.equal(r.posts.at(-1).actorLabel,'龙娘');assert.equal(r.posts.length,base+2);
  const c=r.posts.length;await send('晚安！');r=await finish(c);assert.equal(r.posts.length,c+2);assert.equal(calls.length,0);
  log('point by name and natural close in preview',{named:'龙娘',goodnightReplies:1,models:0});
  const namedBase=r.posts.length;await send('@大肥鱼，杯子放哪儿？',{limit:'1'});r=await finish(namedBase);assert.equal(r.posts.at(-1).actorLabel,'大肥鱼');log('typed direct addressee',{first:r.posts.at(-1).actorLabel,generated:r.posts.length-namedBase-1});
  for(const member of r.members)await invoke('model.save',{roleId:member.id,baseUrl:'http://127.0.0.1:'+api.address().port+'/v1',model:'fixture-'+member.key,authMode:'none'});
  await button('角色模型');await until(async()=>((await view()).mode==='model'),'model room');assert.equal((await view()).posts.length,0);
  mode='chain';turn=0;await send('想一起布置窗台，谁有一个具体想法？');r=await finish(0);
  assert(calls.every(c=>c.trail.includes('月白陶杯')||c.notebookIncluded)); 
  log('model chain',{posts:r.posts.map(x=>[x.actorLabel,x.body]),outcome:r.outcome,requests:calls.filter(x=>x.mode==='chain').length});
  assert.equal(r.posts.length,4);const chain=calls.filter(x=>x.mode==='chain');assert.equal(chain.length,3);assert.equal(new Set(chain.map(x=>x.role)).size,3);assert(chain[1].prior1&&chain[2].prior2);
  mode='single';turn=0;const b=r.posts.length;await send('桌上的纸牌该收哪里？',{target:'dragon'});r=await finish(b);assert.equal(r.posts.length,b+2);assert.equal(r.posts.at(-1).actorLabel,'龙娘');assert.equal(calls.filter(x=>x.mode==='single').length,1);
  log('selected first speaker can stop before reaching three',{role:'龙娘',actualReplies:1,configuredMax:3});
  mode='hold-stop';turn=0;pending=null;await send('先等等，我有件事想说');await until(()=>pending,'held request');
  const speaker=(await view()).speakerId;
  await until(()=>js('document.querySelector(".home-person[data-state=speaking]")?.dataset.roleId==='+JSON.stringify(speaker)),'actual speaking identity');
  const nextSpeaker=(await view()).members.find(m=>m.id!==speaker);
  await js('document.querySelector('+JSON.stringify('.home-person[data-role-id="'+nextSpeaker.id+'"]')+').click()');
  await until(()=>js('document.querySelector("select[aria-label=谁先说]")?.value==='+JSON.stringify(nextSpeaker.key)),'next speaker selected');
  assert.equal(await js('document.querySelector(".home-person[data-state=speaking]").dataset.roleId'),speaker);
  assert.equal(calls.filter(x=>x.mode==='hold-stop').length,1);
  await button('暂停这轮接话');await until(async()=>!(await view()).busy,'stopped');pending();await wait(450);
  await until(()=>js('!document.querySelector(".home-person[data-state=speaking]")'),'house stops speaking');
  assert(!(await view()).posts.some(x=>x.body.includes('不应进入客厅')));log('owner stop',{lateReplies:0,requests:calls.filter(x=>x.mode==='hold-stop').length});
  mode='hold-interject';turn=0;pending=null;await send('这件事我们可以慢点聊');await until(()=>pending,'held before interjection');const late=pending;mode='new';turn=0;await send('我插一句，现在想聊热茶。',{target:'mom',interrupt:true});late();await until(async()=>!(await view()).busy&&(await view()).posts.some(x=>x.body.includes('新话题只聊热茶')),'new topic completed');
  assert(!(await view()).posts.some(x=>x.body.includes('不应进入客厅')));log('new owner message interrupts old round',{newReplies:1,lateOldReplies:0});
  mode='stale-stop';turn=0;pending=null;await send('妈妈先说，大家再聊聊花盆。',{target:'mom'});await until(()=>pending,'second speaker submitted');
  const mom=(await view()).members.find(m=>m.key==='mom'),scope={type:'role',id:mom.id};
  await invoke('runtime.stop',{scope});await until(()=>js('document.querySelector("select[aria-label=谁先说] option[value=mom]")?.disabled'),'paused selection displayed');
  const atStop=calls.length;await send('先停一下',{target:null,interrupt:true});await until(async()=>{const v=await view();return !v.busy&&v.posts.at(-1).body==='先停一下';},'owner silence accepted');
  pending();await wait(350);assert.equal(calls.length,atStop);assert(!(await view()).posts.some(p=>p.body.includes('不应进入客厅')));log('typed stop with a paused former speaker',{submittedBeforeStop:turn,additionalRequests:0,latePosts:0});await invoke('runtime.resume',{scope});
  const policy=structuredClone(MANUAL_RESOURCE_POLICY);policy.limits.root.requests=1;await invoke('runtime.budget',{policy});mode='budget';turn=0;const n=(await view()).posts.length;await send('按这轮限额再给窗台提个建议');r=await finish(n);assert.equal(calls.filter(x=>x.mode==='budget').length,1);assert.equal(r.posts.length,n+2);log('explicit one-request root cap',{modelRequests:1,outcome:r.outcome});
  await button('停用');await submitEditor();await until(async()=>!(await js('document.querySelector("#editor").open'))&&(await invoke('family.notes')).notes[0].status==='retracted','notebook withdrawn');
  assert(!(await invoke('family.notes')).notes[0].usable);log('notebook withdrawal',{usable:false});
  assert.equal(external.length,0);ok=true;
 }catch(e){console.error(e);events.push({failure:e.message,visible:await js('document.body.innerText'),notebook:await invoke('family.notes')});process.exitCode=1;}finally{writes();pending?.();api.closeAllConnections();api.close();app.quit();}
}
async function main(){await new Promise(r=>api.listen(0,'127.0.0.1',r));app.on('browser-window-created',(_e,w)=>{w.show=()=>{};w.webContents.once('did-finish-load',()=>setImmediate(()=>void review(w)));});await import(pathToFileURL(path.join(product,'desktop/main.mjs')).href);}
void main().catch(e=>{console.error(e);app.exit(1);});
