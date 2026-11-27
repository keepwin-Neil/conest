import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {fakeVault} from './fake-vault.mjs';

const stage=path.resolve('reports/owner-memory-decisions-20261108');
const archive=name=>name+'/CohabitStudio-win32-x64/resources/app.asar';
const packages={
  current:archive('release-owner-memory-decisions-beta1'),
  old21:archive('release-memory-candidates-beta1'),
  old20:archive('release-story-diagnostics-beta1')
};
const marker='本机操作回执（主人在这条来信之前作出的决定）：';
const usage={prompt_tokens:20,completion_tokens:30};

async function worker(profile,version,phase) {
  assert(path.resolve(profile).startsWith(stage+path.sep));
  const {Studio}=await import(pathToFileURL(path.resolve(packages[version],'core/service.mjs')));
  const vault=fakeVault(), calls=[];
  const studio=new Studio({directory:profile,vault,autoEnrollNewWithdrawals:true,model:async request=>{
    calls.push(request);
    const task=studio.db.runtime.task(request.requestContext.taskId);
    if(JSON.parse(task.input_json).action==='chat_memory_candidate') {
      return {answer:JSON.stringify({format:'conest-memory-chat-v1',answer:'合成提议答复',candidate:{content:request.messages.at(-1).content,reason:'保留完整合成原话。'}}),usage};
    }
    if(phase==='submitted') finishEarly('submitted');
    if(phase==='unknown') throw Error('合成未知传输');
    return {answer:phase==='currentSeed'?'新回执合成答复':'合成普通回复',usage};
  }});
  vault.bind(studio.db);
  const latest=()=>studio.db.db.prepare(`SELECT t.* FROM runtime_tasks t
    JOIN runtime_order o ON o.task_id=t.id ORDER BY o.sequence DESC LIMIT 1`).get();
  const details={version,phase,calls:0};
  function save() {
    details.calls=calls.length;
    fs.writeFileSync(path.join(profile,version+'-'+phase+'.json'),JSON.stringify(details));
  }
  function finishEarly(at) {
    const task=latest();
    assert(JSON.parse(task.input_json).ownerMemoryDecisions.length===1);
    assert.equal(JSON.parse(task.input_json).maintenance,true);
    Object.assign(details,{at,taskId:task.id});
    save();
    process.exit(0);
  }
  const refsFile=path.join(profile,'references.json');
  let roleId;
  const send=(content,memoryCandidate=false)=>studio.chat({roleId,content,memoryCandidate});
  const list=()=>studio.memoryCandidates.view({roleId});
  const decide=(p,decision)=>studio.memoryCandidates.review({
    roleId,id:p.id,expectedVersion:p.version,reviewHash:p.reviewHash,decision
  });
  const assertNoReceipt=()=>assert(!calls.at(-1).messages[0].content.includes(marker));
  try {
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls.length,0);
    if(['legacySeed','queued','prepared','submitted','unknown'].includes(phase)) {
      roleId=studio.saveRole({name:'合成包往返伙伴',dailyLimit:1000000}).id;
      await studio.saveModel({roleId,baseUrl:'http://127.0.0.1:9/v1',model:'local-substitute',authMode:'none'});
    } else roleId=studio.db.roles()[0].id;
    if(phase==='legacySeed') {
      await send('0.21 已决定的合成旧原话。',true);
      const old=list()[0];decide(old,'accepted');
      await send('由新版本才确认的第一条合成旧候选。',true);
      await send('由新版本才确认的第二条合成旧候选。',true);
      fs.writeFileSync(refsFile,JSON.stringify({oldId:old.id}));
    } else if(phase==='currentSeed') {
      const refs=JSON.parse(fs.readFileSync(refsFile,'utf8'));
      const pending=list().filter(p=>p.status==='pending');
      assert.equal(pending.length,2);
      refs.memoryIds=pending.map(p=>decide(p,'accepted').memoryId);
      await send('合成收件来信。');
      const items=JSON.parse(calls[0].messages[0].content.split(marker)[1].split('\n')[0]);
      assert.deepEqual(items.map(i=>i.提议标识),pending.map(p=>p.id));
      assert(items.every(i=>i.提议标识!==refs.oldId));
      refs.contextId=latest().context_id;
      studio.db.memory.assertContext(refs.contextId);
      fs.writeFileSync(refsFile,JSON.stringify(refs));
    } else if(phase==='oldChat') {
      const refs=JSON.parse(fs.readFileSync(refsFile,'utf8'));
      assert.throws(()=>studio.db.memory.assertContext(refs.contextId));
      await send('旧包里继续正常对话。');
      assertNoReceipt();
      assert(!JSON.stringify(calls[0].messages).includes('新回执合成答复'));
      studio.db.memory.assertContext(latest().context_id);
    } else if(phase==='currentUnchanged') {
      const refs=JSON.parse(fs.readFileSync(refsFile,'utf8'));
      studio.db.memory.assertContext(refs.contextId);
    } else if(phase==='oldEdit') {
      const refs=JSON.parse(fs.readFileSync(refsFile,'utf8'));
      const [a,b]=refs.memoryIds.map(id=>studio.db.memory.listMemories(roleId).find(m=>m.id===id));
      studio.reviseMemory({roleId,id:a.id,expectedVersionId:a.version_id,kind:'inference',content:'旧包写入的合成更正'});
      studio.reviseMemory({roleId,id:b.id,expectedVersionId:b.version_id,status:'retracted'});
    } else if(phase==='currentEdited') {
      const refs=JSON.parse(fs.readFileSync(refsFile,'utf8'));
      assert.throws(()=>studio.db.memory.assertContext(refs.contextId));
      const [a,b]=refs.memoryIds.map(id=>studio.db.memory.listMemories(roleId).find(m=>m.id===id));
      assert.equal(a.content,'旧包写入的合成更正');
      assert.equal(b.status,'retracted');
      await send('回到新版本后的正常交流。');
      assertNoReceipt();
    } else if(phase==='reopen' || phase==='reopenFresh') {
      const task=latest();
      assert(JSON.parse(task.input_json).ownerMemoryDecisions.length===1);
      assert(['cancelled','unknown','failed'].includes(task.state));
      details.recoveredState=task.state;
      if(phase==='reopenFresh') {
        await send('重开后的新来信。');
        assertNoReceipt();
      }
    } else {
      await send('合成中断测试的完整原话。',true);
      decide(list()[0],'rejected');
      if(phase==='queued') studio.runner.schedule=()=>finishEarly('queued');
      if(phase==='prepared') {
        studio.db.runtime.submitAttempt=()=>finishEarly('prepared');
      }
      await assert.rejects(send('携带一次性回执的合成来信。'));
      details.recoveredState=latest().state;
    }
    save();
  } finally {
    studio.shutdown();
    const lock=studio.db.executionLock;
    studio.db.close();
    lock.close();
  }
}

function verify() {
  const electron=createRequire(import.meta.url)('electron');
  const sha=p=>createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const hashes=Object.fromEntries(Object.entries(packages).map(([key,p])=>[key,sha(p)]));
  assert.equal(hashes.old21,'38b6a10a956d958d9e2d5c54434577ddf7676d0973ce0a2976b141632fe8e735');
  assert.equal(hashes.old20,'dd19bd3f7536659b912b0c2f32a7728688cc6f339d0133abdd20c5f513c2363b');
  const run=(profile,version,phase)=>{
    const proc=spawnSync(electron,[fileURLToPath(import.meta.url),'worker',profile,version,phase],{
      env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,encoding:'utf8',timeout:30000
    });
    assert.equal(proc.status,0,proc.error?.message||proc.stderr||proc.stdout);
    return JSON.parse(fs.readFileSync(path.join(profile,version+'-'+phase+'.json')));
  };
  const roundtrip=[];
  for(const old of ['old21','old20']) {
    const profile=fs.mkdtempSync(path.join(stage,old+'-'));
    const phases=[['old21','legacySeed'],['current','currentSeed'],[old,'oldChat'],
      ['current','currentUnchanged'],[old,'oldEdit'],['current','currentEdited']];
    roundtrip.push({old,steps:phases.map(([version,phase])=>run(profile,version,phase))});
  }
  const recovery=[];
  for(const [phase,old] of [['queued','old20'],['queued','old21'],['prepared','old21'],['submitted','old20'],['unknown','old21']]) {
    const profile=fs.mkdtempSync(path.join(stage,'recovery-'+phase+'-'));
    const steps=[run(profile,'current',phase),run(profile,old,'reopen'),run(profile,'current','reopenFresh')];
    assert.equal(steps[1].calls,0);
    assert.equal(steps[2].calls,1);
    recovery.push({phase,old,steps});
  }
  const results={passed:true,hashes,roundtrip,recovery,realModelCalls:0,realQqSends:0};
  fs.writeFileSync(path.join(stage,'packaged-compatibility.json'),JSON.stringify(results,null,2)+'\n');
  console.log('Actual ASAR roundtrips: '+roundtrip.length+'; interrupted task cases: '+recovery.length);
}

if(process.argv[2]==='worker') await worker(...process.argv.slice(3));
else verify();
