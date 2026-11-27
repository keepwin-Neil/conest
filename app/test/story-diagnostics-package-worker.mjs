import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';import {fakeVault} from './fake-vault.mjs';
const stage=path.resolve('reports/story-diagnostics-20261107'),directory=path.resolve(process.env.DIAGNOSTIC_PROFILE),phase=process.env.DIAGNOSTIC_PHASE;assert(directory.startsWith(stage+path.sep));
const legacy=phase==='legacy',root=path.resolve(legacy?'release-story-beta2/CohabitStudio-win32-x64/resources/app.asar':'release-story-diagnostics-beta1/CohabitStudio-win32-x64/resources/app.asar');
const {Studio}=await import(pathToFileURL(path.join(root,'core/service.mjs'))),{ModelCallError}=await import(pathToFileURL(path.join(root,'core/model-outcome.mjs'))),{APP_VERSION}=await import(pathToFileURL(path.join(root,'core/schema.mjs')));
const plan={title:'合成诊断作品',steps:['写一段','一起讨论']},base={format:'conest-story-v1',reply:'一起写下去。',decision:'continue',reason:'先保留这个计划。',plan,draft:'虚构的合成第一稿。',remember:false};
let next=base,calls=0;const vault=fakeVault(),s=new Studio({directory,vault,autoEnrollNewWithdrawals:true,model:async()=>{calls++;if(next==='transport')throw new ModelCallError('MODEL_TRANSPORT_UNKNOWN','SYNTHETIC_PROVIDER_DETAIL');return {answer:JSON.stringify(next),usage:{prompt_tokens:20,completion_tokens:20}};}});vault.bind(s.db);
try{
  let roleId;if(phase==='seed'){const role=s.saveRole({name:'包内诊断合成伙伴',dailyLimit:1000000});roleId=role.id;await s.saveModel({roleId,baseUrl:'http://127.0.0.1:9/v1',model:'packaged-substitute',authMode:'none'});s.story.start({roleId,expectedStoryId:null,expectedVersion:0,allowMemory:false});await s.chat({roleId,content:'第一稿'});next={...base,plan:{...plan,steps:['改变后的第一步','一起讨论']},draft:'SYNTHETIC_REJECTED_CONTENT'};await assert.rejects(s.chat({roleId,content:'继续但改计划'}),e=>e.code==='STORY_CONTINUE_PLAN_MISMATCH');}
  else{roleId=s.db.roles()[0].id;await new Promise(r=>setImmediate(r));assert.equal(calls,0);}
  const before=s.story.view({roleId});
  if(phase==='seed'||phase==='legacy'||phase==='continue'){assert.equal(before.work.draftCount,1);assert.equal(before.execution.reason,'STORY_CONTINUE_PLAN_MISMATCH');}
  if(phase==='continue'){assert.equal(before.execution.failure.code,'STORY_CONTINUE_PLAN_MISMATCH');next={...base,plan:null,draft:'虚构的合成第二稿。'};await s.chat({roleId,content:'明确的一次手动接续'});assert.equal(s.story.view({roleId}).execution.failure,null);next='transport';await assert.rejects(s.chat({roleId,content:'模拟连接中断'}));}
  const view=s.story.view({roleId});if(['continue','reopen'].includes(phase)){assert.equal(view.work.draftCount,2);assert.equal(view.execution.failure.code,'MODEL_TRANSPORT_UNKNOWN');assert(s.db.usage(roleId).unknown>0);}
  assert(!JSON.stringify(s.db.history(roleId)).includes('SYNTHETIC_REJECTED_CONTENT'));
  fs.writeFileSync(path.join(directory,phase+'.json'),JSON.stringify({ok:true,phase,appVersion:APP_VERSION,root,calls,work:view.work,execution:view.execution,usage:s.db.usage(roleId),realModelCalls:0},null,2));
}finally{s.shutdown();const lock=s.db.executionLock;s.db.close();lock.close();}
