import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {app,BrowserWindow,Notification} from 'electron';
import {fakeVault} from './fake-vault.mjs';
const project=fileURLToPath(new URL('../',import.meta.url)),report=path.join(project,'reports/contact-20261107');
const packaged=process.env.CONTACT_PACKAGED==='1',phase=process.env.CONTACT_PHASE||'seed',profile=process.env.COHABIT_DATA_DIR;
assert(path.resolve(profile).startsWith(report+path.sep));
const product=packaged?path.join(project,'release-contact-beta2/CohabitStudio-win32-x64/resources/app.asar'):project;
const {Studio}=await import(pathToFileURL(path.join(product,'core/service.mjs')));
const {MANUAL_RESOURCE_POLICY}=await import(pathToFileURL(path.join(product,'core/budget.mjs')));
let clock=Date.parse('2026-11-07T02:00:00Z')+(phase==='reopen'?3*3600000:0);Date.now=()=>clock;
const events=[],calls=[],external=[],attempts=[];let ok=false,mode='offer',held=false,roleId,shown=0,failed=0;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label){for(let n=0;n<500;n++){const value=await fn();if(value)return value;await wait(30);}throw Error('Timeout '+label);}
const prefix=packaged?'packaged':'source';
const save=()=>fs.writeFileSync(path.join(report,prefix+'-contact-'+phase+'.json'),JSON.stringify({ok,phase,events,calls,external,notification:{supported:Notification.isSupported(),attempts,shown,failed},product},null,2));
const originalShow=Notification.prototype.show;
Notification.prototype.show=function(...args){attempts.push({title:this.title,body:this.body});this.on('show',()=>shown++);this.on('failed',()=>failed++);return originalShow.apply(this,args);};
globalThis.fetch=async(url,options)=>{
  if(new URL(url).href!=='http://127.0.0.1:9/v1/chat/completions'){external.push(String(url));throw Error('Outside native fixture');}
  const input=JSON.parse(options.body);calls.push({model:input.model,messages:input.messages});
  if(mode==='hold'){held=true;return new Promise(()=>{});}
  return new Response(JSON.stringify({choices:[{message:{content:'{"decision":"offer","text":"CONTACT_NATIVE_BODY：一起想故事吗？"}'}}],usage:{prompt_tokens:10,completion_tokens:10}}),{status:200,headers:{'content-type':'application/json'}});
};
app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
if(phase==='seed'){
  const vault=fakeVault(),s=new Studio({directory:path.join(profile,'library'),vault,now:()=>clock,autoEnrollNewWithdrawals:true});vault.bind(s.db);
  roleId=s.family.ensure().members[0].id;s.db.addMessage(roleId,'desktop','user','CONTACT_NATIVE_PRIVATE');
  await s.saveModel({roleId,baseUrl:'http://127.0.0.1:9/v1',model:'native-local-fixture',authMode:'none'});s.saveBudget(structuredClone(MANUAL_RESOURCE_POLICY));
  s.contacts.configure({roleId,expectedVersion:0,expectedConfigId:s.db.publicModelConfig(roleId).id,expectedBudgetId:s.db.runtime.budget.current().id,enabled:true,rules:{timeZone:'UTC',start:'00:00',end:'23:59',minIntervalMinutes:30,dailyLimit:2}});
  fs.writeFileSync(path.join(profile,'role.json'),JSON.stringify({roleId}));s.shutdown();const lock=s.db.executionLock;s.db.close();lock.close();
}else roleId=JSON.parse(fs.readFileSync(path.join(profile,'role.json'))).roleId;
app.on('will-quit',()=>fs.writeFileSync(path.join(report,prefix+'-contact-'+phase+'-exit.json'),JSON.stringify({windows:BrowserWindow.getAllWindows().length,held,calls:calls.length,external})));
app.once('browser-window-created',(_event,main)=>{main.webContents.once('did-finish-load',()=>void (async()=>{
  const js=code=>main.webContents.executeJavaScript(code),invoke=async(action,args={})=>{const r=await js('window.studio.invoke('+JSON.stringify(action)+','+JSON.stringify(args)+')');assert(r.ok,r.error);return r.value;};
  const record=name=>{events.push({name});save();};
  try{
    await until(()=>js('!!document.querySelector(".family-roster")'),'main family');main.setTitle('共栖联系测试 · 临时资料');
    assert.equal((await invoke('snapshot')).accounts.length,0);assert.equal(calls.length,0);
    if(phase==='seed'){
      const before=await invoke('contact.status',{roleId}),p=before.policy;
      const args={roleId,expectedVersion:p.version,expectedConfigId:p.configId,expectedBudgetId:p.budgetId,enabled:false,rules:Object.fromEntries(['timeZone','start','end','minIntervalMinutes','dailyLimit'].map(k=>[k,p[k]])),room:'unsupported-other-room'};
      assert.equal((await js('window.studio.invoke("contact.save",'+JSON.stringify(args)+')')).ok,false);
      assert.equal((await js('window.studio.invoke("contact.dnd",'+JSON.stringify({roleId,expectedVersion:p.version,today:'yes'})+')')).ok,false);
      const after=await invoke('contact.status',{roleId});assert.deepEqual(after.policy,p);assert.deepEqual(after.clock,before.clock);assert.equal(after.used,before.used);assert.deepEqual(after.events,before.events);record('owner IPC rejects unsupported scope and malformed DND without changing authority, counters or events');
    }
    clock+=31*60000;
    if(phase==='reopen'){
      await wait(5600);const status=await invoke('contact.status',{roleId});assert.equal(status.events.length,2);assert(status.events.some(e=>e.state==='unknown'));assert.equal(calls.length,0);assert.equal(attempts.length,0);assert.equal(status.used,2);
      record('restart retains both opportunities and unknown result without replay or old prompt');ok=true;return;
    }
    const status=await until(async()=>{const v=await invoke('contact.status',{roleId});return v.events.some(e=>e.state==='ready')?v:null;},'native scheduler contact');
    assert.equal(calls.length,1);const event=status.events.find(e=>e.state==='ready');assert(event.usable);assert.equal(event.decision,'pending');record('actual main scheduler produces a bound private proposal through local fixture');
    await until(async()=>{const v=await invoke('contact.status',{roleId});return v.events[0].notification!=='pending';},'notification attempted or unavailable');
    for(const n of attempts){assert.doesNotMatch(JSON.stringify(n),/CONTACT_NATIVE_/);assert.equal(n.body,'有一条联系提议。点开后在她的个人空间查看。');}
    record('native notification path contains only name and fixed entry text; result recorded separately');
    await invoke('pets.open');const pet=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==main&&w.webContents.getURL()==='cohabit://pets/index.html'),'pet');
    const petState=await pet.webContents.executeJavaScript('window.companions.read()');assert.doesNotMatch(JSON.stringify(petState),/CONTACT_NATIVE_/);
    record('desktop pets receive no private contact or history body');
    main.webContents.send('studio:navigate',{kind:'contact',roleId,eventId:event.id});
    await until(async()=>{const s=await invoke('contact.status',{roleId});return s.events.find(e=>e.id===event.id)?.decision==='seen';},'contact visible acknowledgment');
    await until(()=>js('document.querySelector("[data-contact-body]")?.textContent.includes("CONTACT_NATIVE_BODY")'),'stable visible contact body after acknowledgment refresh');
    record('native navigation opens exact private proposal before acknowledging seen');
    const hostile=new BrowserWindow({show:false,webPreferences:{preload:path.join(product,'desktop/preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
    await hostile.loadURL('cohabit://app/');
    assert(await hostile.webContents.executeJavaScript('window.studio.invoke("contact.save",{}).then(()=>false,()=>true)'));hostile.destroy();record('wrong native window cannot configure contact');
    main.webContents.setBackgroundThrottling(false);await wait(300);fs.writeFileSync(path.join(report,prefix+'-contact-main.png'),(await main.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());
    mode='hold';clock+=31*60000;await until(()=>held,'second in-flight contact');assert.equal(calls.length,2);record('closing main with an in-flight contact and a desktop pet');ok=true;
  }catch(error){events.push({error:error.message,stack:error.stack});console.error(error);process.exitCode=1;}
  finally{assert.equal(external.length,0);save();main.close();}
})());});
await import(pathToFileURL(path.join(product,'desktop/main.mjs')));
