import assert from 'node:assert/strict';
import https from 'node:https';
import sharp from 'sharp';

export const featureVideo='https://www.bilibili.com/video/BV1ab411c7de/?p=2';
export function servePublication(req,res,posts,lab={}){
  const path=new URL(req.url,'https://api.bilibili.com').pathname;
  const uid=(req.headers.cookie||'').match(/(?:^|;\s*)DedeUserID=(\d+)/)?.[1];
  res.setHeader('content-type','application/json');const json=v=>res.end(JSON.stringify(v));
  if(!uid)return json({code:-101});
  if(path==='/x/web-interface/nav')return json({code:0,data:{isLogin:true,mid:Number(uid)}});
  if(path==='/x/web-interface/view'){
    const release=()=>json({code:0,data:{bvid:'BV1ab411c7de',aid:1001,pages:[{page:1,cid:201},{page:2,cid:202}]}});
    if(lab.holdNextView){const hold=lab.holdNextView;lab.holdNextView=null;void hold().then(release);return;}
    return release();
  }
  assert.equal(req.method,'POST');assert.ok(['/x/v2/reply/add','/x/v2/dm/post'].includes(path));
  const chunks=[];req.on('data',b=>chunks.push(b));req.on('end',()=>{
    const p=new URLSearchParams(Buffer.concat(chunks).toString());posts.push({path,uid,form:Object.fromEntries(p)});
    if(path.endsWith('/add'))json({code:0,data:{rpid_str:'909',reply:{rpid_str:'909',oid:1001,mid:Number(uid),type:1,root:0,parent:0,content:{message:p.get('message')}}}});
    else json({code:0,data:{dmid_str:'707',mid:uid,oid:p.get('oid'),aid:p.get('aid'),bvid:p.get('bvid'),msg:p.get('msg'),progress:p.get('progress')}});
  });
}
export function localPlatform(port,cert){
  return (url,options,callback)=>{
    assert.equal(url.origin,'https://api.bilibili.com');
    return https.request({...options,host:'127.0.0.1',port,servername:'cohabit-test.invalid',ca:cert,path:url.pathname+url.search,
      headers:{...options.headers,Host:url.host}},callback);
  };
}
export function localVision(complete,lab){
  return async args=>{
    if(lab.beforeModel)await lab.beforeModel();
    return complete({...args,fetchImpl:async(_url,request)=>{
      const payload=JSON.parse(request.body);assert.equal(payload.messages.length,2);assert.doesNotMatch(request.body,/FAKE_CHALLENGE_ONLY|SYNTHETIC_SECRET|PRIVATE_CHAT_DISTRACTION/);
      const parts=payload.messages[1].content,e=JSON.parse(parts[0].text);assert.equal(parts.length,2);assert.equal(e.frames.length,6);
      const board=Buffer.from(parts[1].image_url.url.split(',')[1],'base64');
      const pixel=async(left,top)=>[...await sharp(board).extract({left,top,width:1,height:1}).removeAlpha().raw().toBuffer()];
      const first=await pixel(8,8),last=await pixel(520,212);
      assert.ok(first[2]>first[0]*2,'first cell must really be blue');assert.ok(last[0]>last[2]*2,'last cell must really be gold');
      lab.modelCalls++;lab.inspect={first,last,frames:e.frames,evidenceId:e.evidenceId};
      const answer={evidenceId:e.evidenceId,scope:'visual',observations:[{frame:'F1',atMs:e.frames[0].atMs,description:'左上格是蓝色。'},{frame:'F6',atMs:e.frames[5].atMs,description:'最后一格转为金黄色。'}]};
      return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify(answer)}}],usage:{prompt_tokens:30,completion_tokens:12}}));
    }});
  };
}
export async function exerciseFeatures({studio,bili,roles,call,web,cmd,ui,until,check,lab,posts}){
  const a=roles[0],wc=web(0),js=code=>wc.executeJavaScript(code,true);
  const scope=()=>({roleId:a.id,windowId:bili.status(a.id).windowId,epoch:bili.status(a.id).epoch});
  const click=label=>until(()=>ui('(()=>{const b=[...document.querySelectorAll("button")].find(e=>e.textContent==='+JSON.stringify(label)+'&&!e.disabled);if(!b)return false;b.click();return true;})()'));
  const waitButton=label=>until(()=>ui('[...document.querySelectorAll("button")].some(e=>e.textContent==='+JSON.stringify(label)+'&&!e.disabled)'));
  const color=()=>js('window.testGoldAt=performance.now()+1250');
  const start=async()=>{await color();return await cmd(a,'capture');};
  await cmd(a,'navigate',{url:featureVideo});await cmd(a,'mode',{mode:'watch'});
  await until(()=>js('document.querySelector("video")?.currentTime>.2'));
  await js('challenge()');assert.equal((await call('bili.capture',scope())).ok,false);assert.equal(lab.modelCalls,0);
  await js('document.querySelector("iframe").remove()');const initial=await start();
  const preview=await cmd(a,'preview',{evidenceId:initial.id});assert.equal(preview.meta.frames.length,6);assert.equal(lab.modelCalls,0);
  assert.equal((await call('bili.preview',{roleId:roles[1].id,...bili.status(roles[1].id),evidenceId:initial.id})).ok,false);
  check('real media element yields six numbered frames and a local board without a model call; login overlay and cross-role access fail closed');
  lab.beforeModel=async()=>{await js('challenge()');};
  const fee={...scope(),evidenceId:initial.id,expectedConfigId:studio.db.modelConfig(a.id).id,approved:true};
  assert.equal((await call('bili.feedback',fee)).ok,false);assert.equal(lab.modelCalls,0);lab.beforeModel=null;
  await js('document.querySelector("iframe").remove()');
  check('verification appearing after sampling and immediately before payload serialization sends zero image requests');
  await ui('document.querySelector("[data-view=bili]").click()');await waitButton('本地取六帧');
  await color();await click('本地取六帧');await waitButton('查看六格预览');await click('查看六格预览');
  await until(()=>ui('!!document.querySelector("img.bili-board")'));assert.equal(lab.modelCalls,0);
  await waitButton('请伙伴看这段');await click('请伙伴看这段');await waitButton('确认调用一次模型');
  assert.equal(lab.modelCalls,0);await click('确认调用一次模型');
  await until(()=>ui('document.querySelector("#content")?.textContent.includes("最后一格转为金黄色")'));
  const id=studio.biliFeedback.list(a.id).items[0].id,result=studio.biliFeedback.view(a.id,id);
  assert.equal(lab.modelCalls,1);assert.equal(lab.inspect.evidenceId,result.clip.id);
  const original=await studio.biliFeedback.frame(a.id,id,'F6');assert.equal(original.atMs,lab.inspect.frames[5].atMs);
  await assert.rejects(studio.biliFeedback.frame(roles[1].id,id,'F6'));check('owner approves one real serialized visual request; model inspects pixel bytes and the last cited cell reopens at its original time');
  await waitButton('用这段反馈起草公开文字');await click('用这段反馈起草公开文字');
  await until(()=>ui('document.querySelector("#content textarea")?.value.includes("金黄色")'));
  await waitButton('准备本次评论');await click('准备本次评论');await waitButton('确认公开发送这条评论');assert.equal(posts.length,0);
  await click('确认公开发送这条评论');await until(()=>posts.length===1&&bili.publisher.status({roleId:a.id}).items.some(r=>r.state==='confirmed'));
  assert.equal(posts[0].form.oid,'1001');assert.equal(posts[0].uid,'12345');assert.equal(posts[0].path,'/x/v2/reply/add');check('a grounded draft stays local until the separate public comment confirmation, then only its one fixture POST reaches the video target');
  await until(()=>ui('(()=>{const s=[...document.querySelectorAll("#content select")].find(e=>[...e.options].some(o=>o.value==="danmaku"));if(!s)return false;s.value="danmaku";s.dispatchEvent(new Event("change"));return true;})()'));
  let started,release;const waitForRead=new Promise(r=>{started=r;}),held=new Promise(r=>{release=r;});
  lab.holdNextView=async()=>{started();await held;};
  await waitButton('准备本次弹幕');await click('准备本次弹幕');await waitForRead;
  await until(()=>ui('(()=>{const s=[...document.querySelectorAll("#content select")].find(e=>[...e.options].some(o=>o.textContent.startsWith("F6 ·")));if(!s)return false;s.selectedIndex=5;s.dispatchEvent(new Event("change"));return true;})()'));
  release();await until(()=>bili.publisher.status({roleId:a.id}).items.some(r=>r.kind==='danmaku'&&r.atMs===result.clip.frames[0].atMs));
  await new Promise(r=>setTimeout(r,150));
  assert.equal(await ui('[...document.querySelectorAll("button")].some(b=>b.textContent==="确认公开发送这条弹幕"&&!b.disabled)'),false);
  assert.equal(posts.length,1);check('changing F1 to F6 during a delayed preview never enables the old confirmation or sends a request');
  await waitButton('准备本次弹幕');await click('准备本次弹幕');await waitButton('确认公开发送这条弹幕');assert.equal(posts.length,1);
  await click('确认公开发送这条弹幕');await until(()=>posts.length===2&&bili.publisher.status({roleId:a.id}).items.filter(r=>r.state==='confirmed').length===2);
  assert.equal(posts[1].form.oid,'202');assert.equal(posts[1].form.progress,String(result.clip.frames[5].atMs));check('danmaku requires its own confirmation and the fixed CID and exact approved millisecond');
  await js('(()=>{const v=document.querySelector("video");v.srcObject=null;v.src="https://passport.bilibili.com/sample.webm";v.loop=true;v.play();})()');
  await until(()=>js('document.querySelector("video").readyState>=2&&document.querySelector("video").currentTime>0.1'));
  const denied=await call('bili.capture',scope());assert.equal(denied.ok,false);assert.match(denied.error,/不允许读取媒体像素/);
  assert.equal(lab.modelCalls,1);assert.equal(posts.length,2);check('a cross-origin media element without canvas access produces no image, model request or screenshot fallback');
  await cmd(a,'mode',{mode:'owner'});assert.throws(()=>bili.readBinding(a.id));assert.equal(lab.modelCalls,1);
}
