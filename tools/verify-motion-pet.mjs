import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {setTimeout as pause} from 'node:timers/promises';
import {promisify} from 'node:util';

const exec = promisify(execFile);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root,'preview');
const python = path.join(process.env.LOCALAPPDATA,'Programs','Python','Python312','python.exe');
const sha = input => createHash('sha256').update(input).digest('hex');
const origin = 'cohabit://motion/';
const safeName = /^motion-pet(?:-archive)?$/;

function js(win,fn,...args) {
  return win.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`);
}

async function wait(check,label,ms=7500) {
  const limit=performance.now()+ms;
  while (performance.now()<limit) {
    const value=await check();
    if (value) return value;
    await pause(47);
  }
  throw Error(`等待${label}超时。`);
}

async function nativeProbe(mode,status) {
  const {stdout}=await exec(python,['-I','-B','-X','utf8',path.join(root,'tools','verify-native-hwnd.py'),
    mode,String(status.hwnd),String(status.pid)],{windowsHide:true,timeout:6000,encoding:'utf8'});
  return JSON.parse(stdout);
}

function participant(studio) {
  const member=studio.family.record()?.members.find(item=>item.key==='fish');
  assert(member?.id,'缺少小鲸鱼的原角色绑定。');
  const conversation=studio.db.db.prepare("SELECT id FROM conversations WHERE role_id=? AND room='desktop'").get(member.id);
  assert(conversation?.id,'缺少这位伙伴的原桌面对话。');
  return {roleId:member.id,conversationId:conversation.id};
}

async function captureRoundtrip(win,phase) {
  const framesDir=path.join(out,`${phase}-frames`);
  fs.mkdirSync(framesDir,{recursive:true});
  const read = (image=false) => js(win,image=>window.motionCheck.sample(image),image);
  const begin=performance.now();
  assert(await js(win,()=>{const button=document.querySelector('#roundtrip');if (!button||button.disabled) return false;button.click();return true;}));
  const frames=[];
  // Frame timestamps are kept for a truthful preview when the compositor misses a sample.
  for (let n=0;n<170;n++) {
    const sample=await read(true);
    assert(sample?.png?.startsWith('data:image/png;base64,'),'窗口没有出图。');
    const {png,...row}=sample;
    const name=`${String(n).padStart(3,'0')}.png`;
    fs.writeFileSync(path.join(framesDir,name),Buffer.from(png.split(',')[1],'base64'));
    frames.push({...row,name,at:Math.round(performance.now()-begin)});
    const state=await js(win,()=>window.motionCheck.state());
    if (!state.route&&state.events.some(event=>event.kind==='route-done')) break;
    await pause(Math.max(0,48-(performance.now()-begin)%48));
  }
  const state=await js(win,()=>window.motionCheck.state());
  const departures=state.events.filter(event=>event.kind==='depart');
  const walks=frames.filter(frame=>frame.mode==='walk');
  assert.equal(departures.length,2,'往返应该有两段迈步。');
  assert(departures[0].detail.yaw>.85 && departures[1].detail.yaw<-.85,'方向对齐后再迈步。');
  assert(state.events.some(event=>event.kind==='route-done'),'没有走完往返。');
  assert(walks.some(f=>f.yaw>.85) && walks.some(f=>f.yaw<-.85),'缺少两个方向的走路画面。');
  assert(frames.some(f=>Math.abs(f.yaw)<.26),'折返未通过正面区间。');
  assert(frames.every(f=>f.backend==='webgl' && f.xSign===1 && f.scaleX>.3), '转身时的根变换发生压扁或镜像。');
  const spread=Math.max(...frames.map(f=>f.x))-Math.min(...frames.map(f=>f.x));
  assert(spread>110 && Math.abs(frames.at(-1).x-frames[0].x)<8,'桌宠没有走完可见的一来回。');
  assert(walks.some(f=>Math.abs(f.feet[0][1]-f.feet[1][1])>2),'没有测到独立抬脚。');
  fs.writeFileSync(path.join(framesDir,'samples.json'),JSON.stringify({frames,departures},null,2)+'\n');
  return {frameCount:frames.length,spanDip:Number(spread.toFixed(1)),departures:departures.map(e=>e.detail.yaw),
    minimumScaleX:Number(Math.min(...frames.map(f=>f.scaleX)).toFixed(3)),right:true,left:true};
}

export async function runMotionWindowCheck({window,studio,pets,nativePet,coopMotion,integration,profile,phase}) {
  assert(safeName.test(phase));
  const checks=[];
  const identity=participant(studio);
  const requests=()=>studio.db.db.prepare('SELECT count(*) n FROM model_requests').get().n;
  const requestStart=requests();
  if (profile.archive) {
    const audit=JSON.parse(fs.readFileSync(path.join(out,'profile-audit.json'),'utf8'));
    const fish=audit.members.find(member=>member.seat==='fish');
    assert.equal(fish.stableRoleId,identity.roleId);
    assert.equal(fish.originalPrivateConversationId,identity.conversationId);
  }
  const invoke = (name,args={}) => js(window,(name,args)=>window.studio.invoke(name,args),name,args);
  const switchButton = id => js(window,id=>{const button=document.querySelector(id);if(!button)return false;button.click();return true;},id);
  const observe = () => js(coopMotion.window,()=>window.motionCheck.state());
  await wait(()=>js(window,()=>!!document.querySelector('.home-stage')),'客厅');
  assert(await switchButton('#open-pets'));
  const native = await wait(()=>nativePet.status().open && nativePet.status(),'原生实窗');
  assert.equal(native.roleId,identity.roleId);
  await nativeProbe('inspect',native);
  checks.push('原生入口仍使用自有 Win32 分层窗口，角色 ID 与原私聊一致。');

  assert(await switchButton('#open-motion-pet'));
  await wait(()=>coopMotion.status().visible || js(window,()=>{
    const notice=document.querySelector('#notice');
    if (notice?.classList.contains('error')&&notice.textContent) throw Error(notice.textContent);
    return false;
  }),'Coop 动作窗');
  await wait(()=>!nativePet.status().open,'切换后回收原生窗');
  await nativeProbe('closed',native);
  assert(!pets.status().visible);
  const motion=coopMotion.window;
  assert(motion.isVisible() && motion.isAlwaysOnTop() && motion.webContents.getURL()===origin+'index.html');
  const initial=await wait(async()=>{const s=await observe();return s.ready&&s.diagnostics.rigFrames>4&&s;},'动作骨架出图');
  assert.equal(initial.roster.roleId,identity.roleId);
  assert.equal(initial.roster.archive,profile.archive);
  const assetMeta=JSON.parse(fs.readFileSync(path.join(root,'app','ui','coop-motion','art','turn-layers.json'),'utf8'));
  const originalSha=sha(fs.readFileSync(path.join(root,'native-companion','assets','blue-whale-pet.png')));
  const allManifest=JSON.stringify(assetMeta);
  assert(allManifest.includes(originalSha),'B 版素材未绑定 A 版的同一张原画。');
  checks.push('从主窗切到 Coop 动作窗，已用自身原画素材出图，原生窗同时收起。');

  const rect=motion.getContentBounds();
  await wait(()=>coopMotion.zones.length>=6,'浮窗命中区域');
  // Keep the desktop cursor where it is, and feed two fixed coordinates through the real host logic.
  clearInterval(coopMotion.pointerTimer);
  coopMotion.tickPointer({x:rect.x+2,y:rect.y+2});
  assert(coopMotion.ignoring,'浮窗空白区域应穿透。');
  const hit=initial.layout.hit[0];
  coopMotion.tickPointer({x:rect.x+hit.x,y:rect.y+hit.y});
  assert(!coopMotion.ignoring,'角色区域应响应鼠标。');
  coopMotion.tickPointer({x:rect.x+2,y:rect.y+2});
  checks.push('透明窗的空白处穿透，角色和试用按钮保留鼠标命中。');

  const starterRoom=integration.view().residents.find(resident=>resident.roleId===identity.roleId).location;
  assert.equal(initial.roster.location,starterRoom);
  const nextRoom=starterRoom==='厨房'?'客厅':'厨房';
  assert.equal((await invoke('integration.move',{roleId:identity.roleId,location:nextRoom,revision:initial.roster.revision})).ok,true);
  await wait(async()=>{const s=await observe();return s.roster.roleId===identity.roleId && s.roster.location===nextRoom;},'同库房间更新');
  checks.push('两种浮窗读取已绑定角色的同一份小屋位置。');

  let walking=null;
  if (!profile.archive) {
    walking=await captureRoundtrip(motion,phase);
    assert(await js(motion,()=>window.motionCheck.walk('right')));
    await wait(async()=>{const s=await observe();return s.layout.mode==='walk';},'进入走路');
    assert(await js(motion,()=>{document.querySelector('#look').click();return window.motionCheck.state().listening;}));
    const looking=await wait(async()=>{
      const s=await observe();
      return s.listening&&!s.route&&s.layout.mode!=='walk'&&Math.abs(s.diagnostics.lastFrame.yaw)<.3&&s;
    },'停步回头看人');
    assert.equal(looking.diagnostics.backend,'webgl');
    assert(Math.abs(looking.diagnostics.lastFrame.head.eyeScale-1)<.002);
    const png=await motion.capturePage();
    fs.writeFileSync(path.join(out,'Coop动作版实窗.png'),png.toPNG());
    checks.push('按钮触发双向走停及站稳折返，转向通过正面且脸部两眼间距保持。');
    checks.push('行走中点看我取消路线并转回正面。');
  }

  await js(motion,()=>{
    const hit=window.motionCheck.state().layout.hit[0];
    document.querySelector('#stage').dispatchEvent(new MouseEvent('dblclick',{
      bubbles:true,button:0,clientX:hit.x,clientY:hit.y
    }));
  });
  await wait(()=>js(window,id=>document.querySelector('.page-content')?.dataset.chatScope===JSON.stringify([id,'desktop'])&&
    !!document.querySelector('.chat-box'),identity.roleId),'双击回原私聊');
  assert.deepEqual(participant(studio),identity);
  assert.equal(requests(),requestStart);
  checks.push('Coop 动作窗双击回到同一位伙伴的原桌面对话，模型请求未增加。');

  assert.equal((await invoke('pets.open')).value.renderMode,'native');
  await wait(()=>motion.isDestroyed(),'切回原生后关闭动作窗');
  const returned=nativePet.status();
  assert(returned.open&&returned.roleId===identity.roleId&&returned.location===nextRoom);
  await nativeProbe('inspect',returned);
  assert.equal((await invoke('pets.close')).ok,true);
  await nativeProbe('closed',returned);
  assert(!(await invoke('pets.status')).value.visible);
  if (profile.archive) {
    const file=studio.db.db.prepare("SELECT count(*) n FROM messages WHERE role_id=? AND room='desktop'").get(identity.roleId);
    assert.equal(file.n,13);
  }
  checks.push('切回原生版，身份和换房结果保持一致，收起后两只浮窗均关闭。');
  assert.equal(requests(),requestStart);
  fs.writeFileSync(path.join(out,`${phase}.json`),JSON.stringify({ok:true,phase,checks,walking,
    archive:profile.archive,engine:'installed Coop kit/body.js + kit/rig.js',native:'Win32 layered',modelRequestsAdded:0},null,2)+'\n');
}
