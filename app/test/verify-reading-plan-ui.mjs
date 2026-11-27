import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {fixture,mockPages,address,manual} from './web-study-fixture.mjs';

const require=createRequire(import.meta.url),{chromium}=require(path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
const report=fileURLToPath(new URL('../reports/reading-plans-20261104/',import.meta.url));fs.mkdirSync(report,{recursive:true});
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
const f=await fixture({now:()=>clock,configure:false,directory:fs.mkdtempSync(path.join(report,'ui-'))});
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
  clock=Date.parse('2026-11-04T09:00:00+08:00');
  await page.getByText(/今日名额 1 \/ 2/).waitFor({timeout:20000});
  await page.getByRole('heading',{name:'校准手册',exact:true}).waitFor();
  assert.equal(serverReads.length,1);assert.equal(f.bodies.length,0);
  check('the running application timer reads the local fixture at the approved time; model and memory stay untouched');
  clock+=300000;await page.getByText(/今日名额 2 \/ 2/).waitFor({timeout:20000});
  await page.locator('.reading-plan-panel summary').click();
  await page.getByText(/正文未变，沿用上次原文/).waitFor();
  assert.equal(serverReads.length,2);assert.equal(f.studio.db.memories(f.scope.roleId).length,0);
  await page.screenshot({path:path.join(report,'reading-plan.png'),fullPage:true});
  check('the UI reports an unchanged page and opens the same original instead of generating repeated notes');
  await btn('暂停阅读计划').click();await page.getByText(/已暂停 · 北京时间/).waitFor();
  clock+=300000;await f.studio.readingPlans.tick();assert.equal(serverReads.length,2);assert.equal(f.bodies.length,0);
  check('pausing in the actual UI prevents another due slot from making a request');
  clock=Date.parse('2026-11-05T08:59:00+08:00');
  const first=address.replace('/manual','/first'),second=address.replace('/manual','/second');
  await page.getByLabel('公开网页地址',{exact:true}).fill(second);await btn('读取网页').click();
  await page.getByText('来源 '+second,{exact:true}).waitFor();
  const seed=(await f.call('web.list'))[0];assert.equal(seed.url,second);
  await btn('用这份原文设置计划').click();
  await page.getByLabel('公开来源（每行一个 HTTPS 地址）',{exact:true}).fill(first+'\n'+second);
  await page.getByLabel('北京时间（用逗号分开）',{exact:true}).fill('09:00,09:05');
  await page.getByLabel('本角色每天最多计划阅读几次',{exact:true}).fill('1');
  await page.getByLabel('启用定时读页',{exact:true}).check();await btn('保存阅读计划').click();
  await page.getByText(/已启用 · 北京时间/).waitFor();
  const saved=(await f.call('plan.status')).plan;
  assert.deepEqual(saved.sources.map(s=>s.url),[first,second]);assert.equal(saved.sources[1].seedId,seed.id);
  clock+=60000;await f.studio.readingPlans.tick();clock+=300000;await f.studio.readingPlans.tick();
  const today=(await f.call('plan.status')).slots.slice(0,2);
  assert.deepEqual(today.map(s=>[s.source_url,s.state]),[[second,'skipped'],[first,'new']]);
  assert.deepEqual(serverReads,['/manual','/manual','/second','/first']);assert.equal(f.bodies.length,0);
  check('placing a bound article second preserves the editor order and spends the one daily slot on the first URL');
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
}finally{
  net.close();await browser?.close();f.close();await new Promise(r=>server.close(r));
  fs.writeFileSync(path.join(report,'plan-ui.json'),JSON.stringify({checks,passed:checks.length===5&&!errors.length&&!external.length,serverReads,
    directory:f.directory,externalPageRequests:external,pageErrors:errors,syntheticModelCalls:f.bodies.length},null,2));
}
