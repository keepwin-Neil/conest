import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {Studio} from '../core/service.mjs';
import {RecallLab} from '../core/recall-lab.mjs';
import {recallRehearsalModel} from '../desktop/integration-recall.mjs';

const verify=fileURLToPath(new URL('../../profiles/verify/',import.meta.url));
const notLocal=()=>{throw Error('测试只使用本机替身。');};
const WALK='周日一起散步时带上蓝色保温杯。';
const QUESTION='星期天出去遛弯，之前说好拿哪个装热茶的？';
const UPDATED='周日一起散步时带上银色保温杯。';
const DECOY='周日一起散步时给另一位伙伴带橙色保温杯。';
const KEY='desktop.integration.recall.basis.v1:';

async function fixture(embedder=null) {
  fs.mkdirSync(verify,{recursive:true});
  assert.equal(path.resolve(fs.realpathSync(verify)),path.resolve(verify));
  const directory=fs.mkdtempSync(path.join(verify,'recall-core-'));
  const library=path.join(directory,'library');
  const calls=[];
  const studio=new Studio({directory:library,vault:{get:notLocal},connectorFactory:notLocal,autoEnrollNewWithdrawals:true,
    model:args=>{calls.push(args);return recallRehearsalModel(args);}});
  const store=studio.db,db=store.db,lock=store.executionLock;
  const lab=studio.recallLab=new RecallLab(store,embedder);
  try {
    const roleId=studio.saveRole({name:'合成小鲸鱼',dailyLimit:1000000}).id;
    const peerId=studio.saveRole({name:'合成另一位伙伴'}).id;
    await studio.saveModel({roleId,baseUrl:'http://127.0.0.1:9/v1',model:'recall-test-local',authMode:'none'});
    const room=store.memory.createLocal(roleId,{name:'另一条原会话'}).room;
    const remember=(content,owner=roleId,where='desktop')=>{
      const sourceId=store.addMessage(owner,where,'user',content);
      const id=studio.saveMemory({roleId:owner,room:where,sourceId,content,kind:'observation'});
      return store.memories(owner,where).find(row=>row.id===id);
    };
    const send=async content=>{
      const envelope=await studio.chat({roleId,content,returnEnvelope:true});
      const row=db.prepare('SELECT message_id AS id FROM message_derivations WHERE context_id=?').get(envelope.contextId);
      const args={roleId,room:'desktop',messageId:row.id};
      return {args,basis:lab.basis(args),answer:envelope.answer,prompt:calls.at(-1).messages};
    };
    return {studio,store,db,lab,calls,roleId,peerId,room,remember,send,
      async close(){await lab.close();studio.shutdown();try{store.close();}finally{lock.close();}
        fs.rmSync(directory,{recursive:true,force:true,maxRetries:3,retryDelay:100});}};
  }catch(error){studio.shutdown();try{store.close();}finally{lock.close();}throw error;}
}

const omitted=entry=>!Object.hasOwn(entry,'content')&&entry.sources.length===0;

test('classic / hybrid use the same private source and only the current version can be read',async()=>{
  const fx=await fixture();
  try {
    const entry=fx.remember(WALK);
    const foreign=fx.remember(DECOY,fx.peerId);
    fx.remember('周日散步时在另一条会话用红色保温杯。',fx.roleId,fx.room);
    fx.lab.mode('classic');
    const classic=await fx.send(QUESTION);
    assert.equal(classic.basis.decision,'clarify');
    assert.equal(classic.basis.items[0]?.method,'background');
    fx.lab.mode('hybrid');
    const hybrid=await fx.send(QUESTION);
    assert.equal(hybrid.basis.items.length,1);
    assert.equal(hybrid.basis.items[0].content,WALK);
    assert.equal(hybrid.basis.items[0].method,'concept');
    assert.equal(hybrid.basis.items[0].version,1);
    assert(hybrid.answer.includes(WALK));
    assert(!JSON.stringify(hybrid.prompt).includes(DECOY));
    const link={...hybrid.args,sourceId:entry.sourceIds[0]};
    assert.equal(fx.lab.source(link).body,WALK);
    assert.throws(()=>fx.lab.basis({...hybrid.args,roleId:fx.peerId}));
    assert.throws(()=>fx.lab.basis({...hybrid.args,room:fx.room}));
    assert.throws(()=>fx.lab.source({...link,sourceId:foreign.sourceIds[0]}));
    const persisted=fx.db.prepare('SELECT value FROM settings WHERE key=?').get(KEY+hybrid.args.messageId).value;
    assert(!persisted.includes(WALK));
    fx.studio.reviseMemory({roleId:fx.roleId,id:entry.id,expectedVersionId:entry.version_id,content:UPDATED,kind:'observation'});
    const past=fx.lab.basis(hybrid.args).items[0];
    assert.equal(past.state,'superseded');
    assert(omitted(past));
    assert.deepEqual(fx.lab.source(link),{state:'superseded',version:1});
    const updated=await fx.send(QUESTION);
    assert.equal(updated.basis.items[0].content,UPDATED);
    assert.equal(updated.basis.items[0].version,2);
    assert(updated.answer.includes(UPDATED));
    const current=fx.store.memories(fx.roleId,'desktop').find(row=>row.id===entry.id);
    fx.studio.reviseMemory({roleId:fx.roleId,id:entry.id,expectedVersionId:current.version_id,status:'retracted'});
    assert(omitted(fx.lab.basis(updated.args).items[0]));
    assert.equal(fx.lab.basis(updated.args).items[0].state,'withdrawn');
    const after=await fx.send(QUESTION);
    assert.equal(after.basis.decision,'clarify');
    assert.deepEqual(after.basis.items,[]);
    assert(!after.prompt[0].content.includes(WALK));
    // Withdrawing one card does not revoke its independently usable chat original.
    assert(after.prompt.some(message=>message.role==='user'&&message.content===WALK));
    assert(!JSON.stringify(after.prompt).includes(UPDATED));
    fx.store.memory.retractSource(fx.roleId,'desktop',entry.sourceIds[0]);
    const stopped=await fx.send(QUESTION);
    assert.deepEqual(stopped.basis.items,[]);
    assert(!JSON.stringify(stopped.prompt).includes(WALK));
    assert(!JSON.stringify(stopped.prompt).includes(UPDATED));
  }finally{await fx.close();}
});

test('revalidate version and withdrawal after a pending vector search',async()=>{
  let begin,resume;
  const entered=new Promise(resolve=>{begin=resolve;}),hold=new Promise(resolve=>{resume=resolve;});
  const embedder={available:true,async score(query,rows){begin({query,rows});await hold;return new Map(rows.map(row=>[row.id,.98]));},close(){}};
  const fx=await fixture(embedder);
  try {
    const entry=fx.remember(WALK);
    fx.remember(DECOY,fx.peerId);
    fx.remember('周日散步时携带灰色保温杯。',fx.roleId,fx.room);
    const pending=fx.send(QUESTION);
    const batch=await entered;
    assert.deepEqual(batch.rows.map(row=>row.content),[WALK]);
    fx.store.memory.retractSource(fx.roleId,'desktop',entry.sourceIds[0]);
    resume();
    const finished=await pending;
    assert.equal(finished.basis.decision,'clarify');
    assert.deepEqual(finished.basis.items,[]);
    assert(!JSON.stringify(finished.prompt).includes(WALK));
    assert(!JSON.stringify(finished.prompt).includes(DECOY));
  }finally{resume();await fx.close();}
});

test('an encoder failure falls back to concepts, and clock choices are bound to both original statements',async()=>{
  const fx=await fixture({available:true,score:async()=>new Map(),close(){}});
  try {
    fx.remember(WALK);
    const a=fx.remember('周一：给蓝雪花浇水前先摸土，土干了再浇。');
    const b=fx.remember('周四：给蓝雪花浇水前先看天，预报有雨就先等一等。');
    const walk=await fx.send(QUESTION);
    assert.equal(walk.basis.engine,'concept');
    assert.equal(walk.basis.items[0].content,WALK);
    const ambiguous=await fx.send('蓝雪花浇水的约定是什么？');
    assert.equal(ambiguous.basis.reason,'ambiguous');
    assert.deepEqual(ambiguous.basis.items,[]);
    assert.match(ambiguous.answer,/周一|周四/);
    const context=fx.db.prepare('SELECT context_id FROM message_derivations WHERE message_id=?').get(ambiguous.args.messageId).context_id;
    const choices=fx.db.prepare("SELECT source_key FROM context_sources WHERE context_id=? AND source_key LIKE 'M:%'").all(context);
    assert.deepEqual(new Set(choices.map(row=>row.source_key)),new Set(['M:'+a.id,'M:'+b.id]));
    assert.throws(()=>fx.lab.source({...ambiguous.args,sourceId:a.sourceIds[0]}));
    const chosen=await fx.send('周四');
    assert.equal(chosen.basis.items[0].method,'time');
    assert.equal(chosen.basis.items[0].content,b.content);
    await fx.send('蓝雪花浇水的约定是什么？');
    fx.store.memory.retractSource(fx.roleId,'desktop',b.sourceIds[0]);
    const stale=await fx.send('周四');
    assert.equal(stale.basis.decision,'clarify');
    assert.deepEqual(stale.basis.items,[]);
  }finally{await fx.close();}
});

test('a failure writing the basis rolls back the reply and adoption receipt together',async()=>{
  const fx=await fixture();
  try {
    fx.remember(WALK);
    fx.db.exec(`CREATE TEMP TRIGGER fail_recall_basis BEFORE INSERT ON settings
      WHEN NEW.key LIKE 'desktop.integration.recall.basis.v1:%' BEGIN SELECT RAISE(ABORT,'synthetic basis write failed'); END`);
    await assert.rejects(fx.studio.chat({roleId:fx.roleId,content:QUESTION}),/synthetic basis write failed/);
    assert.equal(fx.db.prepare("SELECT count(*) n FROM messages WHERE speaker='assistant'").get().n,0);
    assert.equal(fx.db.prepare("SELECT count(*) n FROM task_messages WHERE phase='output'").get().n,0);
    assert.equal(fx.db.prepare("SELECT count(*) n FROM model_requests WHERE status='completed'").get().n,0);
    assert.equal(fx.db.prepare("SELECT count(*) n FROM task_attempts WHERE state='succeeded'").get().n,0);
    assert.equal(fx.db.prepare('SELECT count(*) n FROM settings WHERE key LIKE ?').get(KEY+'%').n,0);
    assert(fx.store.history(fx.roleId).some(row=>row.speaker==='user'&&row.content===QUESTION));
  }finally{await fx.close();}
});
