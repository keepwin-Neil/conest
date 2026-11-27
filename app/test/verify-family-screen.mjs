import {isMainUiAsset,uiContentType} from './ui-assets.mjs';
import {extractFile} from '@electron/asar';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {Studio} from '../core/service.mjs';
import {fakeVault} from './fake-vault.mjs';
import {createCommandDispatcher} from '../desktop/commands.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),sourceMode=process.argv.includes('--source'),report=path.join(root,'reports/private-chat-entry-beta2-20261109',sourceMode?'source-ui':'packaged-ui');
const asar=path.join(root,'release-private-chat-entry-beta2/CohabitStudio-win32-x64/resources/app.asar');
fs.mkdirSync(report,{recursive:true});
const profile=fs.mkdtempSync(path.join(report,'screen-'));
const require=createRequire(import.meta.url),{chromium}=require(path.join(os.homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'));
const vault=fakeVault(),studio=new Studio({directory:profile,vault,autoEnrollNewWithdrawals:true,model:()=>{throw Error('unexpected model');}});vault.bind(studio.db);
const dispatch=createCommandDispatcher({studio,dialog:{},window:null}),server=http.createServer((req,res)=>{
  const file=req.url==='/'?'index.html':req.url.slice(1);if(!isMainUiAsset(file)){res.writeHead(404);return res.end();}
  res.setHeader('content-type',uiContentType(file));res.end(sourceMode?fs.readFileSync(path.join(root,'ui',file)):extractFile(asar,path.join('ui',file)));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
try{
  browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
  const page=await browser.newPage({viewport:{width:1240,height:840},deviceScaleFactor:1}),origin='http://127.0.0.1:'+server.address().port;
  const external=[],failedResources=[],pageErrors=[];
  page.on('pageerror',e=>pageErrors.push(e.message));
  page.on('response',r=>{if(r.status()>=400)failedResources.push(r.url());});
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():(external.push(route.request().url()),route.abort()));
  const invocations=[];
  await page.exposeFunction('__familyInvoke',(action,args)=>{invocations.push({action,args});return dispatch(action,args);});
  await page.addInitScript(()=>{window.studio={invoke:(a,args={})=>window.__familyInvoke(a,args),onChange:fn=>{window.__familyChange=fn;}};});
  studio.on('change',()=>{if(!page.isClosed())void page.evaluate(()=>window.__familyChange?.()).catch(()=>{});});
  await page.goto(origin+'/#family');
  await page.locator('.home-person').first().waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('.home-figure.portrait-loaded').length===3&&document.querySelector('.home-room-art')?.naturalWidth>0);
  assert.equal(await page.locator('#nav [data-view]').count(),13);
  assert.equal(await page.locator('#nav [aria-current=page]').getAttribute('data-view'),'family');
  assert.equal(await page.locator('.home-conversation').evaluate(n=>!!(n.compareDocumentPosition(document.querySelector('.family-notebook'))&Node.DOCUMENT_POSITION_FOLLOWING)),true);
  await page.screenshot({path:path.join(report,'共栖新版客厅.png'),animations:'disabled'});
  const home=studio.family.record(),mom=home.members[0].id,dragon=home.members[1].id;
  assert.equal(await page.locator('.home-person').count(),3);
  assert.deepEqual(await page.locator('.home-person').evaluateAll(nodes=>nodes.map(n=>n.dataset.roleId)),home.members.map(m=>m.id));
  assert.equal(await page.locator('.home-private:visible').count(),3);
  assert.equal(await page.locator('.home-person[aria-pressed="true"]').count(),0);
  assert.equal(await page.locator('.home-seat').evaluateAll(seats=>seats.every(seat=>
    seat.children.length===2&&[...seat.children].every(button=>button.tagName==='BUTTON'&&!button.querySelector('button')))),true);
  const counts=()=>Object.fromEntries(['roles','scenes','conversations','messages','runtime_tasks','model_requests'].map(table=>
    [table,studio.db.db.prepare('SELECT count(*) n FROM '+table).get().n]));
  const originals=home.members.map(({id},index)=>{
    const conversation=studio.db.db.prepare("SELECT id FROM conversations WHERE role_id=? AND room='desktop'").get(id);
    assert(conversation,'the role already has its original desktop conversation');
    const marker='合成原私聊标记-'+index;
    studio.db.addMessage(id,'desktop','user',marker);
    return {id,conversationId:conversation.id,marker,name:studio.db.role(id).name};
  });
  const navigationStart=invocations.length,before=counts(),privateChats=[];
  await page.setViewportSize({width:920,height:650});
  for(const member of originals){
    const actor=page.locator('.home-person[data-role-id="'+member.id+'"]');
    const privateChat=page.getByRole('button',{name:'和'+member.name+'单独聊聊',exact:true});
    await actor.focus();await page.keyboard.press('Tab');
    assert(await privateChat.evaluate(n=>n===document.activeElement));
    await page.keyboard.press('Enter');
    const title=page.getByRole('heading',{name:'和'+member.name+'单独聊聊',exact:true});
    await page.waitForFunction(()=>document.activeElement?.id==='page-title',null,{timeout:7000}).catch(async error=>{
      throw Error('私聊入口未聚焦 '+member.name+' '+JSON.stringify(await page.evaluate(()=>({
        view:document.body.dataset.page,title:document.querySelector('#page-title')?.outerHTML,focused:document.activeElement?.outerHTML.slice(0,160),notice:document.querySelector('#notice')?.textContent,
      }))),{cause:error});
    });
    assert(await title.isVisible());
    const toolbar=page.locator('#content .toolbar select');
    assert.equal(await toolbar.nth(0).inputValue(),member.id);
    assert.equal(await toolbar.nth(1).inputValue(),'desktop');
    await page.getByText(member.marker,{exact:true}).waitFor();
    for(const other of originals.filter(other=>other.id!==member.id))assert.equal(await page.getByText(other.marker,{exact:true}).count(),0);
    assert.equal(studio.db.db.prepare("SELECT id FROM conversations WHERE role_id=? AND room='desktop'").get(member.id).id,member.conversationId);
    privateChats.push(member);
    if(privateChats.length===1)await page.screenshot({path:path.join(report,'原桌面私聊.png')});
    await page.locator('[data-view="family"]').click();
    await page.locator('.home-private').first().waitFor();
  }
  assert.deepEqual(counts(),before);
  assert.deepEqual(invocations.slice(navigationStart).filter(row=>row.action==='history')
    .map(row=>[row.args.roleId,row.args.room]),originals.map(member=>[member.id,'desktop']));
  assert(!invocations.slice(navigationStart).some(row=>['chat.send','family.send','role.save','conversation.create'].includes(row.action)));
  await page.setViewportSize({width:1240,height:840});
  await page.getByRole('button',{name:'在客厅说句话',exact:true}).click();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='对客厅说点什么');
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.locator('.home-person[data-role-id="'+dragon+'"]').focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>document.querySelector('select[aria-label="谁先说"]')?.value==='dragon');
  assert(await page.getByRole('textbox',{name:'对客厅说点什么'}).evaluate(n=>n===document.activeElement));
  assert.equal(studio.db.db.prepare('SELECT count(*) n FROM model_requests').get().n,0);
  await page.getByRole('combobox',{name:'谁先说',exact:true}).selectOption('mom');
  await page.waitForFunction(id=>document.querySelector('.home-person[data-role-id="'+id+'"]')?.getAttribute('aria-pressed')==='true',mom);
  assert.equal(await page.locator('.home-private[data-role-id="'+mom+'"]').count(),1);
  await page.getByRole('combobox',{name:'谁先说',exact:true}).selectOption('dragon');
  await page.waitForFunction(id=>document.querySelector('.home-person[data-role-id="'+id+'"]')?.getAttribute('aria-pressed')==='true',dragon);
  assert.equal(studio.db.roles().length,3);assert.equal(studio.db.db.prepare('SELECT count(*) n FROM model_requests').get().n,0);
  await page.getByRole('button',{name:'收起小屋',exact:true}).click();
  await page.locator('.home-room.compact').waitFor();
  assert.equal(await page.locator('.home-person').count(),3);
  await page.getByRole('button',{name:'展开小屋',exact:true}).click();
  const tools=page.locator('.home-window-tools');
  assert.equal(await tools.evaluate(n=>n.open),false);
  await tools.locator('summary').focus();await page.keyboard.press('Enter');
  const restore=tools.getByRole('button',{name:'找回桌面伙伴',exact:true});
  await restore.focus();
  await dispatch('runtime.stop',{scope:{type:'role',id:mom}});
  await page.waitForFunction(id=>document.querySelector('.home-person[data-role-id="'+id+'"]')?.dataset.state==='paused',mom);
  assert.equal(await tools.evaluate(n=>n.open),true);
  assert(await restore.evaluate(n=>n===document.activeElement));
  await tools.locator('summary').click();
  await dispatch('runtime.resume',{scope:{type:'role',id:mom}});
  await page.getByRole('button',{name:'暂停全部',exact:true}).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('.home-person')].every(n=>n.dataset.state==='paused'));
  await page.getByRole('button',{name:'恢复运行',exact:true}).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('.home-person')].every(n=>n.dataset.state==='idle'));
  await page.locator('.home-person[data-role-id="'+mom+'"]').click();
  await page.getByRole('textbox',{name:'对客厅说点什么'}).fill('窗边那盆薄荷冒了两片叶子，大家想给它取什么名字？');
  await page.getByRole('button',{name:'发送到客厅',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.family-line').length===4);
  await page.getByText('聊到这里，等你接话。',{exact:true}).waitFor();
  assert.equal(studio.family.view('preview').posts.length,4);assert.equal(studio.db.db.prepare('SELECT count(*) n FROM model_requests').get().n,0);
  await page.getByRole('button',{name:'＋ 记一件事',exact:true}).click();
  await page.getByRole('textbox',{name:'想一起记住的事',exact:true}).fill('我们给小家起名叫青铃。门边放着一只月白陶杯，想慢慢收集大家的故事。');
  await page.getByRole('textbox',{name:'事情发生的时间（可留空）',exact:true}).fill('2026年11月5日');
  await page.getByRole('button',{name:'记下来，供家里使用',exact:true}).click();
  await page.locator('.family-note').waitFor();assert(studio.family.notes.view().notes[0].usable);
  assert.equal(studio.db.db.prepare('SELECT count(*) n FROM model_requests').get().n,0);
  // The renderer coalesces service updates for 400 ms before replacing the page.
  await page.waitForTimeout(500);
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({path:path.join(report,'house-source.png'),fullPage:true});
  for(const width of [920,640,390]){
    await page.setViewportSize({width,height:width===920?650:800});
    assert.equal(await page.locator('.family-line').count(),4);
    await page.locator('.family-log').scrollIntoViewIfNeeded();
    await page.locator('.family-log').evaluate(n=>n.scrollTop=n.scrollHeight);
    const lastVisible=await page.locator('.family-log').evaluate(n=>{const a=n.getBoundingClientRect(),b=n.lastElementChild.getBoundingClientRect();return b.top<a.bottom&&b.bottom>a.top;});
    assert(lastVisible,'latest reply must be reachable by scrolling');
    await page.locator('.family-log').screenshot({path:path.join(report,'house-'+width+'-chat.png')});
    await page.evaluate(()=>window.scrollTo(0,0));
    if(width===920){
      const nav=await page.locator('#nav').evaluate(n=>{n.scrollTop=n.scrollHeight;const item=n.querySelector('[data-view=events]').getBoundingClientRect();return item.bottom<=n.getBoundingClientRect().bottom+1;});
      assert(nav,'The last sidebar item is reachable at minimum desktop height');
      await page.locator('#nav').evaluate(n=>n.scrollTop=0);
      await page.screenshot({path:path.join(report,'house-920-viewport.png')});
      await page.getByRole('button',{name:'收起小屋',exact:true}).click();
      await page.locator('.home-room.compact').waitFor();
      await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:path.join(report,'house-920-collapsed.png')});
      await page.getByRole('textbox',{name:'对客厅说点什么'}).scrollIntoViewIfNeeded();
      assert(await page.getByRole('button',{name:'发送到客厅',exact:true}).isVisible());
      await page.screenshot({path:path.join(report,'house-920-compose.png')});
      await page.getByRole('button',{name:'展开小屋',exact:true}).click();await page.evaluate(()=>window.scrollTo(0,0));
    }
    const layout=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth+1,castWidth:getComputedStyle(document.querySelector('.home-cast')).width,columns:getComputedStyle(document.querySelector('.home-cast')).gridTemplateColumns,actors:[...document.querySelectorAll('.home-person')].map(n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width};})}));
    await page.screenshot({path:path.join(report,'house-'+width+'.png'),fullPage:true});
    assert(!layout.overflow,JSON.stringify({width,layout}));assert(layout.actors.every(r=>r.left>=0&&r.right<=width&&r.width>=44),JSON.stringify({width,layout}));
    assert(await page.locator('.home-private').evaluateAll(buttons=>buttons.length===3&&buttons.every(button=>{
      const r=button.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.width>=44&&r.height>=36;
    })));
  }
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await page.locator('.home-person .home-figure').first().evaluate(n=>{n.closest('button').dataset.state='speaking';return getComputedStyle(n).animationName;}),'none');
  assert.deepEqual(external,[]);assert.deepEqual(failedResources,[]);assert.deepEqual(pageErrors,[]);
  const result={ok:true,sourceMode,asarSha256:sourceMode?null:createHash('sha256').update(fs.readFileSync(asar)).digest('hex'),external,failedResources,pageErrors,windowToolsKeyboardAndRefresh:true,roles:home.members.map(m=>m.id),keyboardSelection:true,privateRouting:true,privateChats,privateNavigationWriteDelta:0,rolePause:true,globalPause:true,narrowWidths:[920,640,390],reducedMotion:true,visiblePortraits:3,navigationEntries:13,lastSidebarEntryReachable:true,jumpToComposer:true,notesAfterConversation:true,modelCalls:0};
  fs.writeFileSync(path.join(report,'house-source-ui.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
}finally{await browser?.close();await new Promise(r=>server.close(r));studio.shutdown();const lock=studio.db.executionLock;studio.db.close();lock.close();}
