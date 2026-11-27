import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {app,BrowserWindow} from 'electron';
import {fakeVault} from './fake-vault.mjs';
const project=fileURLToPath(new URL('../',import.meta.url)),report=path.join(project,'reports/story-20261107');
const packaged=process.env.STORY_PACKAGED==='1',phase=process.env.STORY_PHASE||'seed',profile=process.env.COHABIT_DATA_DIR;
assert(path.resolve(profile).startsWith(report+path.sep));
const product=packaged?path.join(project,'release-story-beta2/CohabitStudio-win32-x64/resources/app.asar'):project;
const {Studio}=await import(pathToFileURL(path.join(product,'core/service.mjs')));
const events=[],calls=[],external=[];let ok=false,hold=false,held=false,roleId;
const proposal={format:'conest-story-v1',reply:'我想先写一个很短的开头。',decision:'continue',reason:'这样可以一起慢慢改。',plan:{title:'STORY_NATIVE_TITLE',steps:['共写一个小片段','讨论一次修改']},draft:'虚构故事：STORY_NATIVE_DRAFT 小鸟推开了山间小屋的门。',remember:true};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn,label){for(let n=0;n<300;n++){const value=await fn();if(value)return value;await wait(30);}throw Error('Timeout '+label);}
const prefix=packaged?'packaged':'source';
const save=()=>fs.writeFileSync(path.join(report,prefix+'-story-'+phase+'.json'),JSON.stringify({ok,phase,events,calls,external,product,nativePhysicalActions:0},null,2));
globalThis.fetch=async(url,options)=>{
  if(new URL(url).href!=='http://127.0.0.1:9/v1/chat/completions'){external.push(String(url));throw Error('Outside story native fixture');}
  const input=JSON.parse(options.body);calls.push({model:input.model,messages:input.messages});
  if(hold){held=true;return new Promise(()=>{});}
  return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(proposal)}}],usage:{prompt_tokens:20,completion_tokens:40}}),{status:200,headers:{'content-type':'application/json'}});
};
app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-background-networking');app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
if(phase==='seed'){
  const vault=fakeVault(),s=new Studio({directory:path.join(profile,'library'),vault,autoEnrollNewWithdrawals:true});vault.bind(s.db);
  roleId=s.family.ensure().members[0].id;
  await s.saveModel({roleId,baseUrl:'http://127.0.0.1:9/v1',model:'native-local-story',authMode:'none'});
  fs.writeFileSync(path.join(profile,'role.json'),JSON.stringify({roleId}));s.shutdown();const lock=s.db.executionLock;s.db.close();lock.close();
}else roleId=JSON.parse(fs.readFileSync(path.join(profile,'role.json'))).roleId;
app.on('will-quit',()=>fs.writeFileSync(path.join(report,prefix+'-story-'+phase+'-exit.json'),JSON.stringify({windows:BrowserWindow.getAllWindows().length,held,calls:calls.length,external})));
app.once('browser-window-created',(_event,main)=>{main.webContents.once('did-finish-load',()=>void(async()=>{
  const js=code=>main.webContents.executeJavaScript(code),invoke=async(action,args={})=>{const r=await js('window.studio.invoke('+JSON.stringify(action)+','+JSON.stringify(args)+')');assert(r.ok,r.error);return r.value;};
  const record=name=>{events.push({name});save();};
  try{
    await until(()=>js('!!document.querySelector(".family-roster")'),'main family');main.setTitle('共栖共创验证 · 临时合成资料');assert.equal((await invoke('snapshot')).accounts.length,0);assert.equal(calls.length,0);
    if(phase==='reopen'){
      const view=await invoke('story.view',{roleId});assert.equal(view.work.draftCount,1);assert.equal(view.work.lastChoice,'continue');assert.equal(view.usable,true);await wait(600);assert.equal(calls.length,0);record('native reopen retains saved draft, role identity and choice without replaying interrupted work');
      await invoke('chat.send',{roleId,content:'现在继续讨论。',attachments:[]});assert.equal(calls.length,1);assert(JSON.stringify(calls[0].messages).includes('STORY_NATIVE_DRAFT'));const after=await invoke('story.view',{roleId});assert.equal(after.work.draftCount,2);assert.equal(after.drafts.length,2);record('fresh actual input after reopen sees the persisted draft and commits the next version');ok=true;return;
    }
    assert.equal((await js('window.studio.invoke("story.start",'+JSON.stringify({roleId,room:'qq',expectedVersion:0,allowMemory:true})+')')).ok,false);assert.equal((await invoke('story.view',{roleId})).work,null);record('native owner endpoint rejects unsupported story scope without side effects');
    await invoke('story.start',{roleId,allowMemory:true,expectedStoryId:null,expectedVersion:0});assert.equal(calls.length,0);await invoke('chat.send',{roleId,content:'我们共写一个短故事。',attachments:[]});const state=await invoke('story.view',{roleId});assert.equal(state.work.draftCount,1);assert(state.usable);const history=await invoke('history',{roleId});assert.equal(history.memories[0].claim.createdBy,'role:'+roleId);assert(history.memories[0].usable);record('production IPC and real packaged model adapter save plan, draft and correctly attributed memory through local response');
    main.webContents.send('studio:navigate',{kind:'private',roleId});await until(()=>js('document.querySelector(".story-card")?.textContent.includes("STORY_NATIVE_TITLE")'),'story card');record('original private chat renders the saved story card');
    await invoke('pets.open');const pet=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==main&&w.webContents.getURL()==='cohabit://pets/index.html'),'pet');const petState=await pet.webContents.executeJavaScript('window.companions.read()');assert.doesNotMatch(JSON.stringify(petState),/STORY_NATIVE_/);record('desktop pet projection contains no private story plan or draft');
    const hostile=new BrowserWindow({show:false,webPreferences:{preload:path.join(product,'desktop/preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});await hostile.loadURL('cohabit://app/');assert(await hostile.webContents.executeJavaScript('window.studio.invoke("story.start",{}).then(()=>false,()=>true)'));hostile.destroy();record('another native window cannot issue owner story commands');
    const paused=await invoke('story.control',{roleId,storyId:state.work.id,expectedVersion:state.work.version,userPaused:true});assert.equal(paused.work.lastChoice,'continue');assert(paused.work.userPaused);await invoke('story.control',{roleId,storyId:paused.work.id,expectedVersion:paused.work.version,userPaused:false});assert.equal(calls.length,1);record('pause and resume retain role choice and create no new model request');
    main.webContents.setBackgroundThrottling(false);await wait(200);fs.writeFileSync(path.join(report,prefix+'-story-main.png'),(await main.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());
    hold=true;void invoke('chat.send',{roleId,content:'另写一稿，但测试中将关闭程序。',attachments:[]}).catch(()=>{});await until(()=>held,'in-flight story');assert.equal(calls.length,2);record('main closes with an unfinished story request and an open companion window');ok=true;
  }catch(error){events.push({error:error.message,stack:error.stack});console.error(error);process.exitCode=1;}
  finally{assert.equal(external.length,0);save();main.close();}
})());});
await import(pathToFileURL(path.join(product,'desktop/main.mjs')));
