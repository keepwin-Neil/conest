import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {app,BrowserWindow,screen} from 'electron';
import {Studio} from '../core/service.mjs';
import {fakeVault} from './fake-vault.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),report=path.join(root,'reports/contact-20261107');
const packaged=process.env.PET_PACKAGED==='1',phase=process.env.PET_PHASE||'seed',interactive=phase==='interactive';
const product=packaged?path.join(root,'release-contact-beta2/CohabitStudio-win32-x64/resources/app.asar'):root;
const events=[],external=[];let ok=false;
assert(path.resolve(process.env.COHABIT_DATA_DIR).startsWith(report+path.sep));
if(phase==='seed'){
  const vault=fakeVault(),seed=new Studio({directory:path.join(process.env.COHABIT_DATA_DIR,'library'),vault,autoEnrollNewWithdrawals:true});vault.bind(seed.db);
  seed.db.setSetting('desktop.pets.pinned',true);seed.shutdown();seed.db.close();
}
app.disableHardwareAcceleration();app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
globalThis.fetch=()=>{external.push('unexpected fetch');throw Error('External requests forbidden');};
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label){for(let n=0;n<200;n++){const value=await fn();if(value)return value;await wait(50);}throw Error('Timeout '+label);}
function record(name,facts={}){events.push({name,...facts});}
async function run(main){
  const js=code=>main.webContents.executeJavaScript(code);
  const invoke=async(action,args={})=>{const r=await js('window.studio.invoke('+JSON.stringify(action)+','+JSON.stringify(args)+')');assert(r.ok,r.error);return r.value;};
  let pet;
  try{
    await until(()=>js('document.querySelectorAll(".home-person").length===3'),'home startup');
    assert.equal(BrowserWindow.getAllWindows().length,1);record('pets closed by default');
    const before=await invoke('snapshot');
    await Promise.all([invoke('pets.open'),invoke('pets.open')]);
    pet=await until(()=>BrowserWindow.getAllWindows().find(w=>w!==main&&w.webContents.getURL()==='cohabit://pets/index.html'),'pet window');
    const petJS=code=>pet.webContents.executeJavaScript(code);
    const callPet=async(method,arg)=>{const r=await petJS('window.companions.'+method+'('+((arg===undefined)?'':JSON.stringify(arg))+')');assert(r.ok,r.error);return r.value;};
    await until(()=>petJS('document.querySelectorAll(".pet").length===3'),'three pets');
    assert(!pet.isAlwaysOnTop());assert.equal(await petJS('typeof window.companions.pin'),'undefined');
    assert.equal(BrowserWindow.getAllWindows().length,2);record('one host for repeated open',{members:3});
    if(interactive){
      main.setTitle('共栖桌宠测试 · 临时资料');pet.setTitle('共栖桌宠测试 · 桌面伙伴');
      main.show();pet.show();pet.focus();
      fs.writeFileSync(path.join(report,'interactive-ready.json'),JSON.stringify({profile:process.env.COHABIT_DATA_DIR,mainId:main.id,petId:pet.id,bounds:pet.getBounds(),workArea:screen.getDisplayMatching(pet.getBounds()).workArea},null,2));
      return;
    }
    const state=await callPet('read');assert.equal(state.members.length,3);
    assert.equal(await petJS('typeof window.studio'),'undefined');
    assert.equal(await petJS('typeof require'),'undefined');
    const roleId=state.members[1].id;
    assert.deepEqual(state.members.map(m=>m.id),(await invoke('family.view')).members.map(m=>m.id));
    if(phase==='seed'){
      const extra=await invoke('role.save',{name:'测试外部角色',persona:'PRIVATE_PERSONA_MARKER',dailyLimit:1000});
      await invoke('memory.save',{roleId:extra.id,content:'PRIVATE_MEMORY_MARKER'});
      await invoke('model.save',{roleId:state.members[0].id,baseUrl:'https://example.invalid/SECRET_ENDPOINT/v1',model:'SECRET_MODEL',authMode:'none'});
      const publicState=JSON.stringify(await callPet('read'));assert.doesNotMatch(publicState,/PRIVATE_|SECRET_|persona|messages|posts|credential|baseUrl/);
      assert.equal((await petJS('window.companions.privateChat('+JSON.stringify(extra.id)+')')).ok,false);
      record('minimal projection and family target gate');
      const attacker=new BrowserWindow({show:false,webPreferences:{partition:'conest-pets',preload:path.join(root,'test/pet-attacker-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
      await attacker.loadURL('cohabit://pets/index.html');
      for(const [channel,action] of [['studio:command','snapshot'],['pets:request','state'],['pets:request','pause']]){
        const denied=await attacker.webContents.executeJavaScript('window.attacker.invoke('+JSON.stringify(channel)+','+JSON.stringify(action)+',{}).then(()=>false,()=>true)');assert(denied);
      }attacker.destroy();record('wrong window rejected by both IPC channels');
      await callPet('select',roleId);
      await until(()=>js('document.querySelector("select[aria-label=谁先说]")?.value==="dragon"'),'selected target');
      await callPet('privateChat',roleId);
      await until(()=>js('!!document.querySelector("textarea[aria-label=聊天内容]")'),'private destination');
      assert.equal(await js('document.querySelector("#content .toolbar select").value'),roleId);
      assert.equal((await invoke('model.requests',{roleId:state.members[0].id})).length,0);
      assert.equal((await invoke('model.requests',{roleId})).length,0);record('navigation keeps identity and generates no model requests');
      await callPet('home');await invoke('pets.hideMain');assert(!main.isVisible());assert(pet.isVisible());
      await callPet('hide');assert(main.isVisible());assert(!pet.isVisible());
      await invoke('pets.open');await invoke('pets.hideMain');assert(!main.isVisible());
      await callPet('close');await until(()=>main.isVisible(),'main restored after pet close');
      await invoke('pets.open');pet=BrowserWindow.getAllWindows().find(w=>w!==main);await until(()=>pet.webContents.getURL().includes('pets/index'),'reopened pet');
      record('hiding or closing last visible pet restores main');
      pet.focus();
      const startBounds=pet.getBounds();
      const start=await callPet('drag','start').catch(()=>null);
      assert.equal(start,null);
      const dragStart=await petJS('window.companions.drag("start",'+(startBounds.x+25)+','+(startBounds.y+25)+')');
      assert(dragStart.ok&&dragStart.value.token);
      const oldToken=dragStart.value.token;
      await invoke('pets.hideMain');await callPet('hide');await invoke('pets.open');pet.focus();
      const beforeReplay=pet.getBounds();
      const replay=await petJS('window.companions.drag("move",'+(startBounds.x+100)+','+(startBounds.y+100)+','+JSON.stringify(oldToken)+')');
      assert.equal(replay.ok,false);assert.deepEqual(pet.getBounds(),beforeReplay);record('hidden drag token cannot replay');
      const current=pet.getBounds(),tokenResult=await petJS('window.companions.drag("start",'+(current.x+30)+','+(current.y+30)+')');
      assert(tokenResult.ok&&tokenResult.value.token);await wait(30500);pet.focus();
      const expired=await petJS('window.companions.drag("move",'+(current.x+50)+','+(current.y+50)+','+JSON.stringify(tokenResult.value.token)+')');
      assert.equal(expired.ok,false);assert.deepEqual(pet.getBounds(),current);record('idle drag token expires');
      const area=screen.getDisplayMatching(pet.getBounds()).workArea;
      pet.setPosition(area.x+40,area.y+40);await wait(350);
      const bounds=pet.getBounds();assert(bounds.x>=area.x&&bounds.y>=area.y);
      fs.writeFileSync(path.join(report,(packaged?'packaged':'source')+'-saved-pet-position.json'),JSON.stringify(bounds));
      await invoke('pets.restore');const recovered=pet.getBounds();
      assert(recovered.x>=area.x&&recovered.x+recovered.width<=area.x+area.width);record('native position and recovery',{bounds:recovered,displayCount:screen.getAllDisplays().length});
      await callPet('pause');assert((await invoke('snapshot')).runtime.paused);assert((await callPet('read')).paused);record('global stop');
      pet.webContents.setBackgroundThrottling(false);await wait(500);
      await petJS('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
      fs.writeFileSync(path.join(report,(packaged?'packaged':'source')+'-pets.png'),(await pet.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());
      fs.writeFileSync(path.join(report,(packaged?'packaged':'source')+'-pet-last-bounds.json'),JSON.stringify(pet.getBounds()));
      const last=pet.getBounds();pet.setPosition(last.x-12,last.y-12);
      fs.writeFileSync(path.join(report,(packaged?'packaged':'source')+'-pet-last-bounds.json'),JSON.stringify(pet.getBounds()));
      record('position moved immediately before main close');
    }else{
      assert((await callPet('read')).paused);
      const last=JSON.parse(fs.readFileSync(path.join(report,(packaged?'packaged':'source')+'-pet-last-bounds.json'))),current=pet.getBounds();
      assert.equal(current.x,last.x);assert.equal(current.y,last.y);record('explicit reopen retains position and paused state');
    }
    assert.equal(external.length,0);assert(before.accounts.length===0);ok=true;
  }catch(error){console.error(error);events.push({error:error.message,stack:error.stack});process.exitCode=1;}
  finally{
    if(!interactive||!pet){fs.writeFileSync(path.join(report,(packaged?'packaged':'source')+'-pets-'+phase+'.json'),JSON.stringify({ok,phase,events,external,product},null,2));main.close();}
  }
}
app.once('browser-window-created',(_event,main)=>{main.webContents.once('did-finish-load',()=>void run(main));});
await import(pathToFileURL(path.join(product,'desktop/main.mjs')).href);
