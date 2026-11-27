import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {extractFile} from '@electron/asar';
const root=process.cwd(),report=path.join(root,'reports/contact-20261107'),packaged=process.argv.includes('--packaged');
const asar=path.join(root,'release-contact-beta2/CohabitStudio-win32-x64/resources/app.asar');
const {chromium}=createRequire(import.meta.url)(path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
const server=http.createServer((req,res)=>{
  const name=req.url==='/'?'pets.html':req.url.slice(1);
  if(!['pets.html','pets.css','pets.js','companion-figure.js'].includes(name)){res.writeHead(404);res.end();return;}
  res.setHeader('content-type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html;charset=utf-8');
  res.end(packaged?extractFile(asar,'ui/'+name):fs.readFileSync(path.join(root,'ui',name)));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
try{
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage(),origin='http://127.0.0.1:'+server.address().port,external=[];
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():(external.push(route.request().url()),route.abort()));
  await page.addInitScript(()=>{
    const response=()=>Promise.resolve({ok:true,value:{mode:'model',members:[{id:'mom',key:'mom',name:'Mom'+('X'.repeat(60)),ready:false,paused:false},{id:'dragon',key:'dragon',name:'GPT 龙娘',ready:false,paused:false},{id:'fish',key:'fish',name:'DS 娘',ready:false,paused:false}],paused:false,roomStopped:false,restricted:false,needsSetup:false,speakerId:null,mainVisible:false}});
    window.companions={read:response,home:response,hide:response,close:response,pause:response,quit:response,select:response,privateChat:response,drag:response,onChange:()=>{}};
  });
  const layouts=[];
  for(const width of [480,360,320]){
    await page.setViewportSize({width,height:300});await page.goto(origin);
    await page.locator('.pet').first().click();
    assert.equal(await page.locator('#pin').count(),0);
    for(const selector of ['#hide','#select','#private','#pause','#quit']){
      await page.locator(selector).scrollIntoViewIfNeeded();
      const box=await page.locator(selector).boundingBox();assert(box&&box.x>=0&&box.x+box.width<=width&&box.y>=0&&box.y+box.height<=300,selector);
    }
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert(!overflow);
    await page.locator('#pet-panel').evaluate(n=>n.scrollTop=0);
    await page.screenshot({path:path.join(report,(packaged?'packaged':'source')+'-pet-layout-'+width+'.png')});
    layouts.push({width,height:300,longName:true,hiddenMainLabel:true,controlsReachable:true});
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.locator('.pet .home-figure').first().evaluate(n=>{n.closest('button').dataset.state='speaking';return getComputedStyle(n).animationName;}),'none');
  assert.equal(external.length,0);
  fs.writeFileSync(path.join(report,(packaged?'packaged':'source')+'-pet-layout.json'),JSON.stringify({ok:true,fixture:'renderer layout with synthetic public state; not real display hardware',layouts,reducedMotion:true,external},null,2));
  console.log('Pet layout, long names and reduced motion passed.');
}finally{await browser?.close();await new Promise(r=>server.close(r));}
