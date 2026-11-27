import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {fixture,mockPages,address,manual} from './web-study-fixture.mjs';

const require=createRequire(import.meta.url),{chromium}=require(path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
const report=fileURLToPath(new URL('../reports/study-drafts-20261104/',import.meta.url));fs.mkdirSync(report,{recursive:true});
const ui=fileURLToPath(new URL('../ui/',import.meta.url)),checks=[],external=[],errors=[],serverReads=[];
let seconds=17,page,browser;
const server=http.createServer((req,res)=>{
  if(['/manual','/first','/second','/gone'].includes(req.url)){
    serverReads.push(req.url);res.writeHead(req.url==='/gone'?410:200,{'content-type':'text/html; charset=utf-8'});res.end(req.url==='/gone'?'gone':manual(seconds));return;
  }
  const name=req.url==='/'?'index.html':req.url.slice(1);
  if(!['index.html','app.js','style.css','companion-figure.js'].includes(name)){res.writeHead(404);res.end();return;}
  res.setHeader('content-type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html');
  res.end(fs.readFileSync(path.join(ui,name)));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let clock=Date.parse('2026-11-04T08:59:00+08:00');
const origin='http://127.0.0.1:'+server.address().port;
const f=await fixture({now:()=>clock,configure:true,directory:fs.mkdtempSync(path.join(report,'ui-'))});
f.studio.readingPlans.start();
// Only the test transport maps the already checked public hostname to this fixture server.
const net=mockPages(url=>new Promise((resolve,reject)=>{
  assert.equal(url.hostname,'public.reader.test');
  http.get(origin+url.pathname,r=>{const parts=[];r.on('data',c=>parts.push(c));r.on('end',()=>resolve({status:r.statusCode,body:Buffer.concat(parts).toString('utf8')}));}).on('error',reject);
}));
const btn=name=>page.getByRole('button',{name,exact:true});
const check=name=>{checks.push({name,passed:true});console.log('PASS '+name);};
try{
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  page=await browser.newPage({viewport:{width:1400,height:1000}});page.setDefaultTimeout(12000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():(external.push(route.request().url()),route.abort()));
  await page.exposeFunction('__nativeInvoke',(action,args)=>f.dispatch(action,args));
  await page.addInitScript(()=>{window.studio={invoke:(action,args={})=>window.__nativeInvoke(action,args),onChange(fn){window.__studioChange=fn;}};});
  f.studio.on('change',()=>{if(!page.isClosed())void page.evaluate(()=>window.__studioChange?.()).catch(()=>{});});
  await page.goto(origin+'/');await page.locator('[data-view=study]').click();
  await btn('建立阅读计划').click();
  await page.getByLabel('公开来源（每行一个 HTTPS 地址）',{exact:true}).fill(address);
  await page.getByLabel('北京时间（用逗号分开）',{exact:true}).fill('09:00,09:05,09:10');
  await page.getByLabel('本角色每天最多计划阅读几次',{exact:true}).fill('2');
  assert.equal(await page.getByLabel('启用定时读页',{exact:true}).isChecked(),false);
  await page.getByLabel('启用定时读页',{exact:true}).check();await btn('保存阅读计划').click();
  await page.getByText(/已启用 · 北京时间/).waitFor();
  assert.equal(serverReads.length,0);check('an owner enables a role-specific read-only schedule through the production editor without contacting a site');
  await btn('设置自动整理').click();
  const allow=page.getByLabel('允许这个角色自动调用当前模型生成草稿',{exact:true});
  assert.equal(await allow.isChecked(),false);await allow.check();await btn('保存整理授权').click();
  await page.getByText(/自动整理已启用 · 今日模型整理名额 0/).waitFor();assert.equal(f.bodies.length,0);
  check('a separate explicit model authorization is required and does not immediately submit or backfill');
  clock=Date.parse('2026-11-04T09:00:00+08:00');
  await page.getByText(/待审阅 · https:/).waitFor({timeout:20000});await page.getByText(/待审阅 · https:/).click();
  await page.getByText(/\[P2\] 采用琥珀滤片/).first().waitFor();
  assert.equal(f.bodies.length,1);assert.equal(f.studio.db.history(f.scope.roleId).length,0);assert.equal(f.studio.db.memories(f.scope.roleId).length,0);
  check('the scheduler creates one private draft with a verified paragraph and zero new chat or memory rows');
  await page.screenshot({path:path.join(report,'draft-inbox.png'),fullPage:true});
  await btn('打开这版原文').click();await page.getByRole('heading',{name:'校准手册',exact:true}).waitFor();
  await page.getByText(/待审阅 · https:/).click();await btn('采纳到聊天和记忆书架').click();await btn('待审草稿（0）').waitFor();await btn('全部整理记录').click();await page.getByText(/已采纳 · https:/).waitFor();
  assert.equal(f.studio.db.memories(f.scope.roleId).length,1);assert.equal(f.bodies.length,1);
  check('owner inspects the original and approves the draft through the real screen without a second model call');
  await f.call('plan.pause',{expectedVersion:1});
  const b=f.roles[1].id,times=Array.from({length:6},(_,i)=>'09:0'+i);
  clock=Date.parse('2026-11-05T08:59:00+08:00');
  await f.call('plan.save',{roleId:b,urls:[address],times,dailyLimit:6,enabled:true,expectedVersion:0});
  await f.call('draft.grant',{roleId:b,expectedPlanVersion:1,expectedVersion:0,expectedConfigId:f.studio.db.modelConfig(b).id,enabled:true,dailyLimit:6});
  for(let i=0;i<31;i++){
    seconds=300+i;const day=String(5+Math.floor(i/6)).padStart(2,'0');
    clock=Date.parse('2026-11-'+day+'T'+times[i%6]+':02+08:00');await f.studio.readingPlans.tick();
  }
  await page.locator('#content .toolbar select').first().selectOption(b);
  await btn('待审草稿（31）').waitFor();await btn('下一页草稿').click();
  const countPending=n=>page.waitForFunction(n=>[...document.querySelectorAll('details > summary')].filter(e=>e.textContent.includes('待审阅 · https:')).length===n,n);
  const one=page.getByText(/待审阅 · https:/);await countPending(1);
  await one.click();await page.getByText(/\[P2\] 采用琥珀滤片 300 秒/).first().waitFor();
  await btn('放弃草稿').click();await btn('待审草稿（30）').waitFor();
  await btn('上一页草稿').click();await page.getByText(/待审阅 · https:/).first().waitFor();
  await countPending(30);assert.equal(f.bodies.length,32);
  check('the owner reaches the oldest of 31 pending drafts, checks its source paragraph and discards it without another model call');
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
}finally{
  net.close();await browser?.close();f.close();await new Promise(r=>server.close(r));
  fs.writeFileSync(path.join(report,'draft-ui.json'),JSON.stringify({checks,passed:checks.length===5&&!errors.length&&!external.length,serverReads,
    directory:f.directory,externalPageRequests:external,pageErrors:errors,syntheticModelCalls:f.bodies.length},null,2));
}
