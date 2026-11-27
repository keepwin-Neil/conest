import {servePublication,localPlatform,localVision,exerciseFeatures} from './bili-feature-lab.mjs';
import {app,BrowserWindow,session,ipcMain} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import https from 'node:https';
import {X509Certificate} from 'node:crypto';
import assert from 'node:assert/strict';
import {fakeVault} from './fake-vault.mjs';

const project=fileURLToPath(new URL('../',import.meta.url)),report=path.join(project,'reports/family-notes-20261105');
const [profile,phase,packageMode]=process.argv.slice(2);assert.equal(path.dirname(profile),path.normalize(report));assert.ok(['seed','reopen','features','features-reopen'].includes(phase));const features=phase.startsWith('features'),first=['seed','features'].includes(phase);
const portable=packageMode==='packaged',product=portable?path.join(project,'release-family-notes-beta2/CohabitStudio-win32-x64/resources/app.asar'):project;
const [{Studio},{BiliWindows},{browserPartition},{createCommandDispatcher}]=await Promise.all(
  ['core/service.mjs','desktop/bili-windows.mjs','core/bili-view.mjs','desktop/commands.mjs'].map(p=>import(pathToFileURL(path.join(product,p)))));
app.setPath('userData',profile);app.setPath('sessionData',profile);app.disableHardwareAcceleration();
const fixture=path.join(project,'test/fixtures/bili-site'),cert=fs.readFileSync(path.join(fixture,'fixture-cert.pem'));
const fingerprint=new X509Certificate(cert).fingerprint256,checks=[],posts=[],apiReads=[];
const lab={modelCalls:0,beforeModel:null};
const hosts=['www.bilibili.com','passport.bilibili.com','api.bilibili.com'];
const server=https.createServer({key:fs.readFileSync(path.join(fixture,'fixture-key.pem')),cert},(req,res)=>{
  assert.ok(hosts.includes(req.headers.host));
  if(features&&req.headers.host==='api.bilibili.com')return servePublication(req,res,posts,lab);
  if(req.headers.host==='api.bilibili.com'&&req.method==='GET'){apiReads.push(decodeURIComponent(new URL(req.url,'https://api.bilibili.com').pathname));res.writeHead(200,{'access-control-allow-origin':'*'});return res.end('ok');}
  if(req.method==='POST'){posts.push(req.url);res.writeHead(200,{'content-type':'application/json'});return res.end('{"code":0}');}
  if(features&&req.url==='/sample.webm'){res.writeHead(200,{'content-type':'video/webm'});return res.end(fs.readFileSync(path.join(fixture,'sample.webm')));}
  if(req.url==='/favicon.ico'){res.writeHead(204);return res.end();}
  const match=/^\/owner\/([ab])$/.exec(req.url);
  if(match){const who=match[1];res.writeHead(200,{'content-type':'text/html;charset=utf-8','set-cookie':['fixture_uid='+who+'; Max-Age=3600; Path=/; Secure','fixture_hidden='+who+'; Max-Age=3600; Path=/; Secure; HttpOnly',...(features?['DedeUserID='+(who==='a'?'12345':'23456'),'SESSDATA=SYNTHETIC_SECRET_'+who,'bili_jct='+'c'.repeat(32)].map(v=>v+'; Max-Age=3600; Domain=.bilibili.com; Path=/; Secure'):[])]});
    return res.end('<script>localStorage.setItem("who","'+who+'");</script>本机测试账号');}
  res.writeHead(200,{'content-type':'text/html;charset=utf-8'});
  res.end(req.url.startsWith('/video/')?fs.readFileSync(path.join(fixture,'video.html'),'utf8').replace("n++%20?'#315e54':'#355e58'",features?"performance.now()<(window.testGoldAt||0)?'#2464c8':'#e7ad21'":"n++%20?'#315e54':'#355e58'"):req.url==='/challenge'?'<input type=password value="FAKE_CHALLENGE_ONLY">':'本地页面');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const port=server.address().port;
for(const [name,value] of [['host-resolver-rules',hosts.map(h=>'MAP '+h+' 127.0.0.1:'+port).concat('MAP * ~NOTFOUND').join(',')],['disable-background-networking',''],['no-proxy-server',''],['autoplay-policy','no-user-gesture-required']])app.commandLine.appendSwitch(name,value);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const until=async(fn,ms=15000)=>{const untilAt=Date.now()+ms;while(Date.now()<untilAt){if(await fn())return;await sleep(100);}throw Error('timed out: '+fn.toString().slice(0,100));};
const check=name=>{checks.push(name);console.log('PASS '+name);};
let studio,bili,dashboard,modelCalls=0;
async function run(){
try{
  await app.whenReady();const vault=fakeVault();
  const {complete}=await import(pathToFileURL(path.join(product,'core/model.mjs')));
  const {BiliPublisher}=await import(pathToFileURL(path.join(product,'core/bili-publish.mjs')));
  const {createBiliPublishAdapter}=await import(pathToFileURL(path.join(product,'desktop/bili-publish.mjs')));
  studio=new Studio({directory:path.join(profile,'library'),vault,autoEnrollNewWithdrawals:true,model:features?localVision(complete,lab):()=>{modelCalls++;throw Error('unexpected model');}});vault.bind(studio.db);
  const roles=first?['甲','乙'].map(name=>studio.saveRole({name})):studio.db.roles();assert.equal(roles.length,2);
  if(features&&first){await studio.saveModel({roleId:roles[0].id,baseUrl:'https://example.invalid/v1',model:'fixture',visionModel:'fixture-eye',authMode:'none'});studio.db.addMessage(roles[0].id,'desktop','user','PRIVATE_CHAT_DISTRACTION');}
  bili=new BiliWindows(studio,{visible:false,...(features?{publisherFactory:(s,w,{readBinding})=>new BiliPublisher(s,createBiliPublishAdapter(w,readBinding,localPlatform(port,cert)))}:{})});studio.on('change',()=>bili.reconcile());
  const call=createCommandDispatcher({studio,bili,dialog:{},window:null});
  const cmd=async(role,action,args={})=>{const r=await call('bili.'+action,{roleId:role.id,...bili.status(role.id),...args});assert.ok(r.ok,r.error);return r.value;};
  const sessions=roles.map(role=>{
    const ses=session.fromPartition(browserPartition(studio.db.directory,studio.db.setting('p1b.libraryIdentity'),role.id));
    ses.setCertificateVerifyProc((req,cb)=>cb(hosts.includes(req.hostname)&&new X509Certificate(req.certificate.data).fingerprint256===fingerprint?0:-2));return ses;
  });
  const web=i=>bili.entries.get(roles[i].id).win.webContents;
  const video='https://www.bilibili.com/video/BV1ab411c7de/';
  const identity=async i=>[await web(i).executeJavaScript('localStorage.getItem("who")'),(await sessions[i].cookies.get({url:video,name:'fixture_hidden'}))[0]?.value];
  for(const [i,r] of roles.entries()){
    await cmd(r,'open',{url:first?'https://www.bilibili.com/owner/'+(i?'b':'a'):video});
    assert.deepEqual(await identity(i),Array(2).fill(i?'b':'a'));
  }
  assert.notEqual(sessions[0],sessions[1]);check(first?'separate real Chromium login stores for two roles':'full app restart preserves two isolated accounts and starts in human control');
  if(phase==='features'){
    dashboard=new BrowserWindow({show:false,width:1250,height:880,webPreferences:{preload:path.join(product,'desktop/preload.cjs'),contextIsolation:true,sandbox:true}});
    ipcMain.handle('studio:command',(ev,action,args)=>{assert.equal(ev.sender,dashboard.webContents);return call(action,args);});
    studio.on('change',()=>{if(!dashboard.isDestroyed())dashboard.webContents.send('studio:change');});
    await dashboard.loadFile(path.join(product,'ui/index.html'));const ui=code=>dashboard.webContents.executeJavaScript(code,true);
    await until(()=>ui('!!document.querySelector("[data-view=bili]")'));
    await exerciseFeatures({studio,bili,roles,call,web,cmd,ui,until,check,lab,posts});
    fs.writeFileSync(path.join(report,'feature-panel.png'),(await dashboard.webContents.capturePage()).toPNG());
  }else if(phase==='features-reopen'){
    const id=studio.biliFeedback.list(roles[0].id).items[0].id;
    const output=studio.biliFeedback.view(roles[0].id,id);
    assert.match(output.answer,/金黄色/);assert.equal((await studio.biliFeedback.frame(roles[0].id,id,'F6')).atMs,output.clip.frames[5].atMs);
    assert.equal(bili.publisher.status({roleId:roles[0].id}).items.filter(x=>x.state==='confirmed').length,2);assert.equal(posts.length+lab.modelCalls,0);
    check('after complete restart both send receipts and the cited image survive without another public or model request');
  }else if(phase==='seed'){
    const a=roles[0],old={...bili.status(a.id),roleId:a.id};
    await cmd(a,'navigate',{url:video});await cmd(a,'mode',{mode:'watch'});
    await until(()=>web(0).executeJavaScript('document.querySelector("video")?.currentTime>0.2'));
    assert.equal(await web(0).executeJavaScript('typeof window.studio'), 'undefined');check('remote page has no desktop or QQ command bridge');
    for(const target of ['/x/v2/reply/add','/x/v2/dm/post']){
      assert.equal(await web(0).executeJavaScript('fetch('+JSON.stringify(target)+',{method:"POST",body:"fixture"}).then(()=>true,()=>false)'),false);
    }
    assert.equal(posts.length,0);check('watch mode stops real browser comment and danmaku requests before either fixture endpoint');
    const getRoute=route=>web(0).executeJavaScript('fetch('+JSON.stringify('https://api.bilibili.com'+route)+').then(()=>true,()=>false)');
    assert.equal(await getRoute('/public-info'),true);
    for(const route of ['/x/v2/reply/add','/x/v2/reply/%61dd','/x/v2/dm/post','/x/v2/dm/%70ost','/x/v2/dm/%2570ost'])assert.equal(await getRoute(route),false);
    assert.deepEqual(apiReads,['/public-info']);check('normal read reaches the HTTPS server; raw, escaped and double-escaped posting routes do not');
    const maskStyle='#stage::after{content:"";position:absolute;inset:0;z-index:20000;pointer-events:none;background:transparent}';
    await web(0).executeJavaScript('(()=>{const s=document.createElement("style");s.id="test-mask";s.textContent='+JSON.stringify(maskStyle)+';document.head.append(s);})()');
    const good=await cmd(a,'observe');assert.ok(good.to>good.from&&good.frames>0);assert.equal(bili.status(roles[1].id).history.length,0);check('advancing video produces a private numeric playback record');
    await web(0).executeJavaScript('document.getElementById("stage").style.opacity="0"');
    assert.equal((await call('bili.observe',{roleId:a.id,...bili.status(a.id)})).ok,false);
    await web(0).executeJavaScript('document.getElementById("stage").style.removeProperty("opacity");document.getElementById("test-mask").sheet.cssRules[0].style.background="#e01018"');
    assert.equal((await call('bili.observe',{roleId:a.id,...bili.status(a.id)})).ok,false);
    await web(0).executeJavaScript('document.getElementById("test-mask").sheet.cssRules[0].style.background="transparent"');
    assert.equal(bili.status(a.id).history.length,1);check('a transparent unpainted pseudo wrapper allows the positive control, zero ancestor opacity and a painted ancestor pseudo do not');
    const pseudo=call('bili.observe',{roleId:a.id,...bili.status(a.id)});await sleep(160);
    await web(0).executeJavaScript('(()=>{const p=document.getElementById("test-mask").sheet.cssRules[0].style;p.background="#d12";return new Promise(r=>setTimeout(()=>{p.background="transparent";r(true);},140));})()');
    assert.equal((await pseudo).ok,false);assert.equal(bili.status(a.id).history.length,1);await web(0).executeJavaScript('document.getElementById("test-mask").remove()');
    check('a brief painted ancestor pseudo inserted through CSSOM between timer samples invalidates the ongoing interval');
    for(const pointer of ['auto','none']){
      await web(0).executeJavaScript('(()=>{const d=document.createElement("div");d.id="opaque";d.style.cssText="position:absolute;inset:0;background:#841;pointer-events:'+pointer+'";document.querySelector("#stage").append(d);})()');
      assert.equal((await call('bili.observe',{roleId:a.id,...bili.status(a.id)})).ok,false);
      await web(0).executeJavaScript('document.getElementById("opaque").remove()');
    }
    assert.equal(bili.status(a.id).history.length,1);check('opaque panels covering video prevent a record even if pointer events pass through');
    const brief=call('bili.observe',{roleId:a.id,...bili.status(a.id)});await sleep(160);
    await web(0).executeJavaScript('challenge();new Promise(r=>setTimeout(()=>{document.querySelector("iframe").remove();r(true);},100))');
    assert.equal((await brief).ok,false);assert.equal(bili.status(a.id).history.length,1);check('a verification frame added and removed between timer samples invalidates the whole interval');
    await web(0).executeJavaScript('challenge()');const blocked=await call('bili.observe',{roleId:a.id,...bili.status(a.id)});assert.equal(blocked.ok,false);
    assert.equal(bili.status(a.id).history.length,1);await web(0).executeJavaScript('document.querySelector("iframe").remove()');
    const late=call('bili.observe',{roleId:a.id,...bili.status(a.id)});await sleep(580);await web(0).executeJavaScript('challenge()');
    assert.equal((await late).ok,false);assert.equal(bili.status(a.id).history.length,1);check('an existing or late cross-origin verification overlay suppresses observation');
    await web(0).executeJavaScript('document.querySelector("iframe").remove()');
    const pending=call('bili.observe',{roleId:a.id,...bili.status(a.id)});await sleep(530);await cmd(a,'mode',{mode:'owner'});
    assert.equal((await pending).ok,false);assert.equal(bili.status(a.id).history.length,1);check('human takeover cancels an in-flight observation before it can save a result');
    studio.saveRole({id:a.id,name:'甲改名'});assert.deepEqual(await identity(0),['a','a']);assert.match(bili.entries.get(a.id).win.getTitle(),/甲改名/);
    assert.equal((await call('bili.observe',{...bili.status(a.id),roleId:roles[1].id})).ok,false);check('renaming preserves the account and another role cannot reuse window credentials');
    await cmd(a,'close');await cmd(a,'open',{url:video});assert.equal(bili.status(a.id).mode,'owner');assert.equal((await call('bili.observe',old)).ok,false);
    assert.deepEqual(await identity(0),['a','a']);check('reopen invalidates stale commands without swapping the selected account');
    const wc=web(0),remote=await wc.executeJavaScript('fetch("https://example.invalid/q",{mode:"no-cors"}).then(()=>true,()=>false)');assert.equal(remote,false);
    studio.stopScope({type:'role',id:a.id});assert.equal(bili.status(a.id).open,false);assert.equal(bili.status(roles[1].id).open,true);
    assert.equal((await call('bili.open',{roleId:a.id,url:video})).ok,false);studio.resumeScope({type:'role',id:a.id});check('role pause closes only that role and prevents reopening while paused');
    dashboard=new BrowserWindow({show:false,width:1250,height:880,webPreferences:{preload:path.join(product,'desktop/preload.cjs'),contextIsolation:true,sandbox:true}});
    ipcMain.handle('studio:command',(ev,action,args)=>{assert.equal(ev.sender,dashboard.webContents);return call(action,args);});
    studio.on('change',()=>{if(dashboard&&!dashboard.isDestroyed())dashboard.webContents.send('studio:change');});
    await dashboard.loadFile(path.join(product,'ui/index.html'));const ui=code=>dashboard.webContents.executeJavaScript(code);
    await until(()=>ui('!!document.querySelector("[data-view=bili]")'));await ui('document.querySelector("[data-view=bili]").click()');
    await until(()=>ui('document.querySelector("#content").textContent.includes("播放反馈")'));
    await ui('document.querySelector("#content input[type=url]").value="https://www.bilibili.com/video/BV1ab411c7de/";document.querySelector("#content input[type=url]").dispatchEvent(new Event("input"));[...document.querySelectorAll("button")].find(b=>b.textContent==="打开角色窗口").click()');
    await until(()=>bili.status(a.id).open&&bili.status(a.id).video);
    await until(()=>ui('[...document.querySelectorAll("button")].some(b=>b.textContent==="切到仅观看"&&!b.disabled)'));
    await ui('[...document.querySelectorAll("button")].find(b=>b.textContent==="切到仅观看").click()');
    await until(()=>bili.status(a.id).mode==='watch'&&!web(0).isLoadingMainFrame());
    await until(()=>ui('document.querySelector("#content").textContent.includes("仅观看 ·")'));
    fs.writeFileSync(path.join(report,'bili-dashboard.png'),(await dashboard.webContents.capturePage()).toPNG());check('actual desktop dashboard opens the selected role and switches its native video window to watch mode');
  }else{
    assert.equal(bili.status(roles[0].id).history.length,1);assert.equal(bili.status(roles[1].id).history.length,0);
    assert.ok(roles.every(role=>bili.status(role.id).mode==='owner'));check('numeric playback history remains scoped after restart; no automatic observation or publication');
  }
  for(const s of sessions){await s.cookies.flushStore();s.flushStorageData();}
  assert.equal(modelCalls,0);
  fs.writeFileSync(path.join(report,(portable?'packaged-':'native-')+phase+'.json'),JSON.stringify({phase,portable,checks,publicSubmissions:features?0:posts.length,fixturePosts:posts.length,fakeVisionCalls:lab.modelCalls,inspected:lab.inspect||null,realModelCalls:modelCalls,realQqSends:0},null,2));
}catch(error){console.error(error);process.exitCode=1;}
finally{bili?.dispose();dashboard?.destroy();if(studio){studio.shutdown();studio.db.close();}server.close();app.exit(process.exitCode||0);}
}
void run();
