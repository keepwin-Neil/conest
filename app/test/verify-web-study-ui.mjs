import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {fixture,mockPages,address,manual,report} from './web-study-fixture.mjs';

const require=createRequire(import.meta.url),{chromium}=require(path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
const ui=fileURLToPath(new URL('../ui/',import.meta.url)),checks=[],external=[],errors=[],serverReads=[];
let seconds=17,page,browser;
const server=http.createServer((req,res)=>{
  if(req.url==='/manual'||req.url==='/gone'){
    serverReads.push(req.url);res.writeHead(req.url==='/gone'?410:200,{'content-type':'text/html; charset=utf-8'});res.end(req.url==='/gone'?'gone':manual(seconds));return;
  }
  const name=req.url==='/'?'index.html':req.url.slice(1);
  if(!['index.html','app.js','style.css','companion-figure.js'].includes(name)){res.writeHead(404);res.end();return;}
  res.setHeader('content-type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html');
  res.end(fs.readFileSync(path.join(ui,name)));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let hold=false,release,start;
const origin='http://127.0.0.1:'+server.address().port, f=await fixture({reply:async()=>{
  if(hold){start();await new Promise(r=>release=r);throw Error('submitted then disconnected');}
  return {content:'角色的阅读整理 [P2]。'};
}});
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
  const input=page.getByLabel('公开网页地址',{exact:true});
  await input.fill(address);await btn('读取网页').click();
  await page.getByRole('heading',{name:'校准手册',exact:true}).waitFor();
  await page.getByText(/\[P2\].*YUAN-7Q/).waitFor();assert.deepEqual(serverReads,['/manual']);assert.equal(f.bodies.length,0);
  assert.equal(await page.getByText(/HIDDEN_DECOY/).count(),0);check('UI shows an actual endpoint response, author and numbered source paragraphs before any model call');
  await btn('生成带引用的摘要').click();await page.getByText('摘要已生成，尚未保存到记忆书架。',{exact:true}).waitFor();
  assert.equal(f.studio.db.memories(f.scope.roleId).length,0);assert.equal(f.bodies.length,1);
  await btn('保存到记忆书架').click();await page.getByText('已保存到记忆书架。',{exact:true}).waitFor();
  assert.equal(f.studio.db.memories(f.scope.roleId).length,1);check('model summary preview and explicit durable memory save have separate outcomes');
  await page.locator('[data-view=memory]').click();await btn('查看阅读原文').click();
  await page.getByText(/\[P2\].*YUAN-7Q/).waitFor();check('saved note leads from the memory shelf back to its original paragraphs');
  await page.screenshot({path:path.join(report,'reading-desk.png'),fullPage:true});
  await input.fill(address.replace('/manual','/gone'));await btn('读取网页').click();
  await page.getByRole('alert').filter({hasText:'410'}).waitFor();assert.equal(f.bodies.length,1);check('HTTP 410 is visible as a failed read and does not generate another summary');
  seconds=21;await btn('重新读取并替代这版').click();await page.getByText(/\[P2\].*21 秒/).waitFor();
  const note=f.studio.db.memories(f.scope.roleId)[0];
  assert.equal(f.studio.db.memory.memoryAvailable(f.scope.roleId,'desktop',note.id),false);
  await btn('撤回这份原文').click();await page.getByText('原资料保留供核对，已停止自动引用。',{exact:true}).waitFor();
  check('reread adopts the new text and retires the earlier note; explicit withdrawal closes the new article');
  await input.fill(address);await btn('读取网页').click();await btn('生成带引用的摘要').waitFor();
  const entered=new Promise(r=>start=r);hold=true;
  await btn('生成带引用的摘要').click();await entered;
  await f.call('chat.stop');hold=false;release();
  const retry=btn('接受可能的重复费用，另起一次摘要');await retry.waitFor();
  const before=f.bodies.length;
  assert.equal(await btn('另起一次摘要').count(),0);
  await retry.click();await page.getByText('摘要已生成，尚未保存到记忆书架。',{exact:true}).waitFor();
  assert.equal(f.bodies.length,before+1);assert.equal(f.studio.db.runtime.budget.snapshot().unknownReservations,1);
  check('a locally stopped submission with unknown billing exposes only the explicit bound retry and retains the earlier reservation');
  await page.locator('[data-view=runtime]').click();await page.getByRole('heading',{name:/网页读取/}).first().waitFor();
  check('the runtime ledger identifies web reads separately from model, image and QQ actions');
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
}finally{
  release?.();net.close();await browser?.close();f.close();await new Promise(r=>server.close(r));
  fs.writeFileSync(path.join(report,'web-ui.json'),JSON.stringify({checks,passed:checks.length===7&&!errors.length&&!external.length,serverReads,
    directory:f.directory,externalPageRequests:external,pageErrors:errors,syntheticModelCalls:f.bodies.length},null,2));
}
