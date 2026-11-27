import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {fakeVault} from './fake-vault.mjs';

const stage=path.resolve('reports/memory-decision-view-20261108');
const versions={
  current:'release-memory-decision-view-beta1',
  old22:'release-owner-memory-decisions-beta1'
};
const asar=version=>path.resolve(versions[version],'CohabitStudio-win32-x64/resources/app.asar');
const usage={prompt_tokens:20,completion_tokens:30};
async function worker(directory,version,phase) {
  assert(path.resolve(directory).startsWith(stage+path.sep));
  const {Studio}=await import(pathToFileURL(path.join(asar(version),'core/service.mjs')));
  const {createCommandDispatcher}=await import(pathToFileURL(path.join(asar(version),'desktop/commands.mjs')));
  const vault=fakeVault(),calls=[];
  const studio=new Studio({directory,vault,autoEnrollNewWithdrawals:true,model:async request=>{
    calls.push(request);
    const input=JSON.parse(studio.db.runtime.task(request.requestContext.taskId).input_json);
    const answer=input.action==='chat_memory_candidate'
      ?JSON.stringify({format:'conest-memory-chat-v1',answer:'合成的旧包候选答复',candidate:{content:input.text,reason:'本地合成理由'}})
      :'合成的旧包回执答复';
    return {answer,usage};
  }});
  vault.bind(studio.db);
  const dispatch=createCommandDispatcher({studio});
  const invoke=async(action,args)=>{const r=await dispatch(action,args);assert(r.ok,r.error);return r.value;};
  const references=path.join(directory,'references.json');
  const facts={version,phase};
  try {
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls.length,0);
    if (phase==='seed') {
      const roleId=studio.saveRole({name:'合成历史回执伙伴',dailyLimit:1000000}).id;
      await studio.saveModel({roleId,baseUrl:'http://127.0.0.1:9/v1',model:'local-substitute',authMode:'none'});
      const refs={roleId};
      for (const decision of ['accepted','rejected']) {
        await invoke('chat.send',{roleId,content:'旧包合成原话 '+decision,memoryCandidate:true});
        const [p]=await invoke('memory.candidates',{roleId});
        const result=await invoke('memory.candidate.review',{roleId,id:p.id,expectedVersion:p.version,reviewHash:p.reviewHash,decision});
        refs[decision]={id:p.id,sourceId:p.sourceId,memoryId:result.memoryId};
      }
      await invoke('chat.send',{roleId,content:'旧包实际承载回执的普通来信'});
      refs.replyId=studio.db.history(roleId).at(-1).id;
      assert.equal(calls.length,3);
      fs.writeFileSync(references,JSON.stringify(refs));
    } else {
      const refs=JSON.parse(fs.readFileSync(references,'utf8')),roleId=refs.roleId;
      if (phase==='editOld') {
        const m=studio.db.memories(roleId).find(row=>row.id===refs.accepted.memoryId);
        await invoke('memory.revise',{roleId,id:m.id,expectedVersionId:m.version_id,status:'retracted'});
        await invoke('memory.source.retract',{roleId,id:refs.rejected.sourceId});
      } else {
        const db=studio.db.db;
        const snapshot=()=>JSON.stringify([
          db.prepare('SELECT * FROM settings WHERE key LIKE ? ORDER BY key').all('memory.%'),
          ...['messages','memories','memory_heads','memory_versions','scoped_contexts','context_sources','runtime_tasks','task_attempts','model_requests'].map(table=>db.prepare('SELECT * FROM '+table).all())
        ]);
        const before=snapshot();
        const h=await invoke('history',{roleId,decisionSummaries:true});
        const decisions=await invoke('memory.candidates',{roleId});
        const a=decisions.find(p=>p.id===refs.accepted.id),b=decisions.find(p=>p.id===refs.rejected.id);
        assert(a&&b&&Number.isFinite(a.decidedAt)&&Number.isFinite(b.decidedAt));
        assert.equal((await invoke('memory.candidate.source',{roleId,id:a.id})).body,'旧包合成原话 accepted');
        if (phase==='inspect') {
          const [summary]=h.decisionSummaries;
          assert.equal(h.decisionSummaries.length,1);
          assert.equal(summary.status,'provided');assert.equal(summary.messageId,refs.replyId);
          assert.deepEqual(summary.items.map(i=>i.proposalId),[a.id,b.id]);
          assert.equal((await invoke('memory.candidate.source',{roleId,id:b.id})).body,'旧包合成原话 rejected');
          facts.summary='provided';
        } else {
          assert.deepEqual(h.decisionSummaries,[{messageId:refs.replyId,status:'unavailable'}]);
          assert.equal(a.originalAvailable,true);assert.equal(b.originalAvailable,false);
          assert.equal((await dispatch('memory.candidate.source',{roleId,id:b.id})).ok,false);
          facts.summary='unavailable';
        }
        assert.equal(snapshot(),before);
        facts.readOnly=true;
      }
      assert.equal(calls.length,0);
    }
    facts.localCalls=calls.length;
    fs.writeFileSync(path.join(directory,phase+'.json'),JSON.stringify(facts));
  } finally {
    studio.shutdown();
    const lock=studio.db.executionLock;
    studio.db.close();
    lock.close();
  }
}

function verify() {
  const sha=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const hashes=Object.fromEntries(Object.keys(versions).map(version=>[version,sha(asar(version))]));
  assert.equal(hashes.old22,'cb8943ca922b269d4ce45d9db7f1ca04b90aab061d07a59b44d0513d04f29365');
  const electron=createRequire(import.meta.url)('electron'),directory=fs.mkdtempSync(path.join(stage,'packaged-'));
  const phases=[['old22','seed'],['current','inspect'],['old22','editOld'],['current','inspectAgain']];
  const checks=phases.map(([version,phase])=>{
    const run=spawnSync(electron,[fileURLToPath(import.meta.url),'worker',directory,version,phase],{
      env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,encoding:'utf8',timeout:30000
    });
    assert.equal(run.status,0,run.error?.message||run.stderr||run.stdout);
    return JSON.parse(fs.readFileSync(path.join(directory,phase+'.json')));
  });
  for (const [version,hash] of Object.entries(hashes)) assert.equal(sha(asar(version)),hash);
  fs.writeFileSync(path.join(stage,'packaged-compatibility.json'),JSON.stringify({passed:true,hashes,checks,realModelCalls:0},null,2)+'\n');
  console.log('Actual package roundtrip: '+checks.length+' stages passed');
}

if(process.argv[2]==='worker') await worker(...process.argv.slice(3));
else verify();
