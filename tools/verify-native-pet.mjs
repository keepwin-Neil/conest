import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as pause} from 'node:timers/promises';
import {promisify} from 'node:util';
import {BrowserWindow, screen} from 'electron';

const runFile = promisify(execFile);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const output = path.join(root,'preview');
const python = path.join(process.env.LOCALAPPDATA,'Programs','Python','Python312','python.exe');

async function wait(check,label) {
  for (let n=0; n<90; n++) {
    if (await check()) return;
    await pause(65);
  }
  throw Error(`等待${label}超时。`);
}

async function probe(mode,status,args=[]) {
  const result = await runFile(python,['-I','-B','-X','utf8',path.join(root,'tools','verify-native-hwnd.py'),
    mode,String(status.hwnd),String(status.pid),...args],{windowsHide:true,timeout:7500,encoding:'utf8'});
  return JSON.parse(result.stdout);
}

async function capture(nativePet, status) {
  const {rect} = await probe('inspect',status);
  const a = screen.screenToDipPoint({x:rect[0],y:rect[1]});
  const b = screen.screenToDipPoint({x:rect[2],y:rect[3]});
  const backdrop = new BrowserWindow({x:a.x-16,y:a.y-17,width:b.x-a.x+32,height:b.y-a.y+35,
    show:false,frame:false,skipTaskbar:true,focusable:false,alwaysOnTop:true,
    backgroundColor:'#f4efe4',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
  try {
    await backdrop.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent('<body style="margin:0;background:#f4efe4"></body>'));
    backdrop.showInactive();
    await nativePet.open();
    await pause(175);
    const raw = backdrop.getNativeWindowHandle();
    const hwnd = raw.length===8 ? raw.readBigUInt64LE().toString() : String(raw.readUInt32LE());
    return await probe('capture',status,['--backdrop',hwnd,'--image',path.join(output,'原生小鲸鱼实窗.png')]);
  } finally {
    backdrop.destroy();
  }
}

export async function runNativeWindowCheck({window,studio,pets,nativePet,integration,profile,phase}) {
  const run = (fn,...args) => window.webContents.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`);
  const invoke = (action,args={}) => run((action,args)=>window.studio.invoke(action,args),action,args);
  const checks = [];
  const member = studio.family.record().members.find(item=>item.key==='fish');
  assert(member);
  const count = () => studio.db.db.prepare('SELECT COUNT(*) n FROM model_requests').get().n;
  const before = count();
  const privateId = () => studio.db.db.prepare("SELECT id FROM conversations WHERE role_id=? AND room='desktop'").get(member.id)?.id;
  const conversation = privateId();
  assert(conversation);
  if (profile.archive) {
    const record = JSON.parse(fs.readFileSync(path.join(output,'profile-audit.json'),'utf8')).members.find(item=>item.seat==='fish');
    assert.equal(member.id,record.stableRoleId);
    assert.equal(conversation,record.originalPrivateConversationId);
  }
  await wait(()=>run(()=>!!document.querySelector('.home-stage')),'客厅出现');
  await run(()=>document.querySelector('#open-pets').click());
  await wait(()=>nativePet.status().open,'原生桌宠开启');
  const start = nativePet.status();
  assert.equal(start.roleId,member.id);
  assert.notEqual(start.pid,process.pid);
  assert.notEqual(start.hwnd,null);
  const inspected = await probe('inspect',start);
  assert(!pets.status().visible);
  assert.equal((await invoke('pets.status')).value.renderMode,'native');
  checks.push('首页实际打开自有原生小鲸鱼，透明区域穿透，浮窗置顶且点击不抢焦点');

  if (!profile.archive) {
    const room = integration.view().residents.find(item=>item.roleId===member.id).location;
    const drag = await probe('drag',start);
    assert.equal(integration.view().residents.find(item=>item.roleId===member.id).location,room);
    checks.push('真实 HWND 拖起、移位并落地，屏幕拖动不改变小屋房间');
    const snapshot = integration.view();
    const nextRoom = room==='厨房'?'客厅':'厨房';
    assert.equal((await invoke('integration.move',{roleId:member.id,location:nextRoom,revision:snapshot.revision})).ok,true);
    await wait(()=>nativePet.status().location===nextRoom && nativePet.status().revision===snapshot.revision+1,'房间投影回执');
    assert.equal((await invoke('runtime.stop',{scope:{type:'platform',id:'all'}})).ok,true);
    await wait(()=>nativePet.status().paused,'暂停投影回执');
    assert.equal((await invoke('runtime.resume',{scope:{type:'platform',id:'all'}})).ok,true);
    await wait(()=>!nativePet.status().paused,'恢复投影回执');
    checks.push('小屋换房和暂停由原主程序保存，接收端按同一角色更新');
    await pause(500);
    const shot = await capture(nativePet,nativePet.status());
    fs.writeFileSync(path.join(output,'native-pet-image-check.json'),JSON.stringify({ok:true,size:shot.size,drag},null,2)+'\n');
  }

  await probe('private',nativePet.status());
  await wait(()=>run(id=>document.querySelector('.page-content')?.dataset.chatScope===JSON.stringify([id,'desktop']) &&
    !!document.querySelector('.chat-box'),member.id),'原角色的原私聊');
  assert.equal(privateId(),conversation);
  assert.equal(count(),before);
  checks.push('原生窗口双击回到原角色原桌面对话，身份与会话 ID 保持一致，模型请求数未增加');

  assert.equal((await invoke('pets.close')).ok,true);
  await probe('closed',start);
  assert.equal((await invoke('pets.open')).ok,true);
  await wait(()=>nativePet.status().open,'重开原生桌宠');
  const reopened = nativePet.status();
  assert.notEqual(start.pid,reopened.pid);
  assert.equal(reopened.roleId,member.id);
  await probe('inspect',reopened);
  assert.equal((await invoke('pets.legacy')).ok,true);
  await wait(()=>pets.status().visible && !nativePet.status().open,'旧窗口回退');
  await probe('closed',reopened);
  checks.push('可收起、重开原生窗口，旧三伙伴可显式切回且原生浮窗同时回收');
  assert.equal((await invoke('pets.open')).ok,true);
  const atExit = nativePet.status();
  assert(atExit.open);

  fs.writeFileSync(path.join(output,`${phase}.json`),JSON.stringify({ok:true,phase,checks,
    renderer:'Win32 layered window',electron:process.versions.electron,
    width:inspected.rect[2]-inspected.rect[0],height:inspected.rect[3]-inspected.rect[1],
    detectedMonitorHz:start.hz,archive:profile.archive,modelRequestsAdded:count()-before,
    nativeAtExit:{pid:atExit.pid,hwnd:atExit.hwnd}},null,2)+'\n');
}
