import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {Studio} from '../core/service.mjs';
import {fakeVault} from './fake-vault.mjs';
import {MANUAL_RESOURCE_POLICY} from '../core/budget.mjs';
import {createCommandDispatcher} from '../desktop/commands.mjs';
const stage=path.resolve(process.env.COHABIT_CONTACT_UI_REPORT||'reports/contact-20261107');fs.mkdirSync(stage,{recursive:true});
const {chromium}=createRequire(import.meta.url)(path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
let now=Date.parse('2026-11-07T02:00:00Z'),calls=0,page,browser,holdNext=false,held=null,failDraw=false,navReads=0;
const vault=fakeVault(),studio=new Studio({directory:fs.mkdtempSync(path.join(stage,'ui-')),vault,now:()=>now,autoEnrollNewWithdrawals:true,model:async()=>{calls++;return {answer:'{"decision":"offer","text":"合成提议：继续一起想故事吗？"}',usage:{prompt_tokens:10,completion_tokens:10}};}});vault.bind(studio.db);
const role=studio.saveRole({name:'合成龙娘'});studio.saveRole({name:'另一位合成伙伴'});
const dispatch=createCommandDispatcher({studio}),checks=[],external=[],errors=[];
const check=name=>{checks.push({name,passed:true});console.log('PASS '+name);};
const server=http.createServer((req,res)=>{
  const name=req.url==='/'?'index.html':req.url.slice(1);
  if(!['index.html','app.js','style.css','companion-figure.js'].includes(name)){res.writeHead(404);res.end();return;}
  res.setHeader('content-type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html;charset=utf-8');res.end(fs.readFileSync(path.join('ui',name)));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
const until=async(fn,label)=>{for(let i=0;i<150;i++){if(await fn())return;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Timeout '+label);};
try{
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});page=await browser.newPage({viewport:{width:1320,height:1000}});page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():(external.push(route.request().url()),route.abort()));
  await page.exposeFunction('__nativeInvoke',async(action,args)=>{
    if(action==='contact.status'&&failDraw&&++navReads===2){failDraw=false;return {ok:false,error:'合成页面未能载入'};}
    const result=await dispatch(action,args);
    if(action==='contact.status'&&holdNext){holdNext=false;return new Promise(resolve=>{held=()=>resolve(result);});}
    return result;
  });
  await page.addInitScript(()=>{window.studio={invoke:(action,args={})=>window.__nativeInvoke(action,args),onChange:fn=>{window.__change=fn;},onNavigate:fn=>{window.__navigate=fn;}};});
  studio.on('change',()=>{if(page&&!page.isClosed())void page.evaluate(()=>window.__change?.()).catch(()=>{});});
  const btn=name=>page.getByRole('button',{name,exact:true});
  await page.goto(origin);await page.locator('[data-view=contacts]').click();await btn('编辑联系设置').click();
  const enable=page.getByLabel('启用这位伙伴的主动联系',{exact:true});assert.equal(await enable.isChecked(),false);assert.equal(await enable.isDisabled(),true);
  await page.getByLabel('最短间隔（分钟）',{exact:true}).fill('30');await btn('保存').click();
  await page.locator('#editor').waitFor({state:'hidden'});assert.equal(studio.contacts.policy(role.id).enabled,false);assert.equal(calls,0);
  check('default closed; missing model and budget cannot enable; saving preferences sends nothing');
  await studio.saveModel({roleId:role.id,baseUrl:'http://127.0.0.1:9/v1',model:'synthetic-ui',authMode:'none'});studio.saveBudget(structuredClone(MANUAL_RESOURCE_POLICY));
  await btn('编辑联系设置').click();await enable.check();await page.screenshot({path:path.join(stage,'contact-settings.png')});await btn('保存').click();
  await page.locator('#editor').waitFor({state:'hidden'});assert.equal(studio.contacts.policy(role.id).enabled,true);assert.equal(calls,0);
  check('explicit per-role enable binds current model and selected budget without immediate request');
  studio.contacts.start();now+=31*60000;await studio.contacts.tick();assert.equal(calls,1);const event=studio.contacts.events(role.id)[0];
  await page.getByText('有一条联系提议',{exact:true}).waitFor();assert.equal(event.decision,'pending');
  const navigation={kind:'contact',roleId:role.id,eventId:event.id};
  await btn('＋ 新建角色').click();await page.getByLabel('名字',{exact:true}).fill('尚未保存的编辑草稿');
  await page.evaluate(n=>window.__navigate(n),navigation);await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(await page.getByLabel('名字',{exact:true}).inputValue(),'尚未保存的编辑草稿');assert.equal(await page.locator('#editor').evaluate(n=>n.open),true);assert.equal(studio.contacts.event(event.id).decision,'pending');
  await page.locator('#editor-close').click();check('notification navigation leaves modal draft intact and never marks obscured content seen');
  holdNext=true;held=null;await page.evaluate(n=>window.__navigate(n),navigation);await until(()=>held,'delayed navigation status');
  await page.locator('[data-view=roles]').click();held();await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(await page.locator('#page-title').textContent(),'伙伴们');assert.equal(studio.contacts.event(event.id).decision,'pending');
  check('user page change invalidates a delayed notification navigation');
  failDraw=true;navReads=0;await page.evaluate(n=>window.__navigate(n),navigation);await page.getByText('合成页面未能载入',{exact:true}).waitFor();
  assert.equal(studio.contacts.event(event.id).decision,'pending');check('failed rendering does not mark the proposal viewed');
  await page.evaluate(n=>window.__navigate(n),navigation);await until(()=>studio.contacts.event(event.id).decision==='seen','seen after actual content draw');
  await page.locator('[data-contact-event-id="'+event.id+'"] [data-contact-body]').waitFor({state:'visible'});
  check('notification opens the exact bound proposal and acknowledges only after its content is visible');
  await btn('到个人对话回应').click();await page.getByText('私人桌面对话 · 你与合成龙娘 · 使用中',{exact:true}).waitFor();assert.equal(calls,1);
  check('reply entry reaches the original private conversation without creating an input or model request');
  await page.locator('[data-view=contacts]').click();await btn('今天先不提醒').click();await page.getByText(/勿扰至 /).waitFor();
  assert(studio.contacts.policy(role.id).dndUntil>now);await btn('关闭主动联系').click();assert.equal(studio.contacts.policy(role.id).enabled,false);
  check('owner applies today DND and disables contact through production controls');
  await btn('编辑联系设置').click();await page.getByLabel('允许开始',{exact:true}).fill('11:00');
  const changed=studio.contacts.policy(role.id);studio.contacts.configure({roleId:role.id,expectedVersion:changed.version,enabled:false,rules:Object.fromEntries(['timeZone','start','end','minIntervalMinutes','dailyLimit'].map(k=>[k,changed[k]]))});
  await btn('保存').click();await page.locator('#editor-error').filter({hasText:'联系设置已变化'}).waitFor();
  assert.equal(await page.getByLabel('允许开始',{exact:true}).inputValue(),'11:00');assert.equal(studio.contacts.policy(role.id).start,'10:00');await page.locator('#editor-close').click();
  check('stale settings submission preserves the draft and does not overwrite the newer policy');
  await page.setViewportSize({width:920,height:740});await page.screenshot({path:path.join(stage,'contact-main-920.png'),fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  assert.equal(errors.length,0,errors.join('\n'));assert.equal(external.length,0);
  fs.writeFileSync(path.join(stage,'contact-ui.json'),JSON.stringify({passed:true,checks,externalPageRequests:external,errors,modelCallsToLocalFixture:calls,realModelCalls:0,nativeNotificationShown:false},null,2));
}finally{await browser?.close();studio.shutdown();const lock=studio.db.executionLock;studio.db.close();lock.close();await new Promise(resolve=>server.close(resolve));}
