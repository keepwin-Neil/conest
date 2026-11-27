import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {seedP0} from './p0-fixture.mjs';import {fakeVault} from './fake-vault.mjs';import {Studio} from '../core/service.mjs';import {Store} from '../core/database.mjs';
import {createBackup,restoreBackup,migrateWithBackup,verifyBackup,dumpTables,tableEvidence} from '../core/backup.mjs';import {APP_VERSION,SCHEMA_VERSION,inspectDatabase} from '../core/schema.mjs';
const parent=fileURLToPath(new URL('../reports/p1a-20261102/',import.meta.url));fs.mkdirSync(parent,{recursive:true});const root=fs.mkdtempSync(path.join(parent,'evidence-'));
const directory=path.join(root,'source/library'),legacy=seedP0(directory,{legacy:true});legacy.store.db.exec('PRAGMA user_version=1');const vault=fakeVault();vault.bind(legacy.store);await vault.set('model','SYNTHETIC_LEGACY_CREDENTIAL');
const original=dumpTables(legacy.store.db),before=tableEvidence(original),roleIds=legacy.roles.map(r=>r.id);legacy.store.close();
let implicitOpenRefused=false;try{new Store(directory);}catch(e){implicitOpenRefused=e.code==='DATABASE_MIGRATION_REQUIRED';}assert.equal(implicitOpenRefused,true);
const migration=await migrateWithBackup(directory,path.join(root,'before-migration-backup'));
const raw=new DatabaseSync(path.join(directory,'life.sqlite'),{readOnly:true}),migrated=dumpTables(raw);raw.close();
const preservation=Object.fromEntries(Object.entries(original).map(([table,rows])=>[table,rows.every(row=>migrated[table].some(next=>JSON.stringify(next)===JSON.stringify(row)))&&(table==='settings'||rows.length===migrated[table].length)]));assert.ok(Object.values(preservation).every(Boolean));
let enter,release;const entered=new Promise(r=>enter=r),held=new Promise(r=>release=r),calls=[];
const studio=new Studio({directory,vault,model:async input=>{
  const name=input.config.model,keyMatches=input.key==='SYNTHETIC_KEY_'+name;
  calls.push({roleId:input.requestContext.roleId,configId:input.requestContext.configId,configVersion:input.requestContext.configVersion,requestedModel:name,endpoint:input.config.baseUrl,keyMatches});
  if(name==='role-a-old'){enter();await held;}
  if(input.messages.at(-1).content==='模拟服务失败')throw new Error('synthetic provider unavailable');
  return{answer:'合成回复：'+name,usage:{prompt_tokens:30,completion_tokens:10},reportedModel:'reported-'+name};
}});vault.bind(studio.db);
const initialModels=roleIds.map(id=>studio.db.publicModelConfig(id));assert.equal(new Set(roleIds.map(id=>studio.db.modelConfig(id).credentialRef)).size,3);
const configure=(id,name)=>studio.saveModel({roleId:id,provider:'synthetic',model:name,baseUrl:'https://'+name+'.example.invalid/v1',key:'SYNTHETIC_KEY_'+name});
for(let i=0;i<roleIds.length;i++)await configure(roleIds[i],['role-a-old','role-b','role-c'][i]);
const old=studio.db.modelConfig(roleIds[0]),pending=studio.chat({roleId:roleIds[0],content:'配置变更前发起'});await entered;await configure(roleIds[0],'role-a-new');release();await pending;
for(const roleId of roleIds)await studio.chat({roleId,content:'独立角色合成验证'});
await assert.rejects(studio.chat({roleId:roleIds[2],content:'模拟服务失败'}),/synthetic provider/);
studio.db.saveRole({...studio.db.role(roleIds[2]),name:'DS娘',aliases:['大肥鱼']});const fourth=studio.db.saveRole({name:'自由旅人',useTemplate:false});
const requests=roleIds.flatMap(id=>studio.db.modelRequests(id)),invariants={implicitOpenRefused,originalRowsPreserved:Object.values(preservation).every(Boolean),threeIndependentInitialReferences:initialModels.every(x=>x.version===1),
  allMockCallsUsedExpectedCredentials:calls.every(x=>x.keyMatches),inFlightConfigurationStayedFixed:requests.some(r=>r.config_id===old.id&&r.requested_model==='role-a-old'&&r.status==='completed'),
  subsequentCallUsedNewConfiguration:requests.some(r=>r.requested_model==='role-a-new'&&r.status==='completed'),failureAttributedToItsRole:requests.some(r=>r.role_id===roleIds[2]&&r.status==='failed'),
  noFallbackAfterFailure:calls.length===5,aliasUsesSameIdentity:studio.db.resolveRole('大肥鱼')?.id===roleIds[2],fourthRoleIndependent:fourth.id!==roleIds[2]&&studio.db.publicModelConfig(fourth.id).status==='unconfigured',
  v1BackupRetained:verifyBackup(migration.backupDirectory).manifest.schemaVersion===1};
const backup=await createBackup(directory,path.join(root,'schema2-backup')),restored=await restoreBackup(backup.directory,path.join(root,'gui-profile/library')),copy=new Store(restored.directory);
Object.assign(invariants,{restoredCopyIsolated:copy.recoveryStatus().isolated,restoredCredentialsRemoved:copy.db.prepare("SELECT COUNT(*) n FROM settings WHERE key LIKE 'secret:%'").get().n===0,restoreComparisonPassed:Object.values(restored.report.comparison).every(x=>x.equal)});
const result={date:new Date().toISOString(),appVersion:APP_VERSION,schemaVersion:SCHEMA_VERSION,node:process.version,sqliteVersion:studio.db.db.prepare('SELECT sqlite_version() version').get().version,
  paths:{directory,preMigrationBackup:migration.backupDirectory,backup:backup.directory,guiProfile:path.dirname(restored.directory)},migration,sourceBefore:before,originalRowsPreserved:preservation,
  roleIds,initialModels,calls,requests,invariants,restoreChanges:restored.report.changes,boundaries:{syntheticOnly:true,realModelCalls:0,realQqSends:0,productionMigration:false,modelAuthenticationVerified:false}};
copy.close();studio.shutdown();studio.db.close();assert.ok(Object.values(invariants).every(Boolean));assert.equal(inspectDatabase(path.join(directory,'life.sqlite')).schemaVersion,2);
fs.writeFileSync(path.join(root,'p1a-evidence.json'),JSON.stringify(result,null,2));fs.writeFileSync(path.join(parent,'latest-evidence.json'),JSON.stringify({directory:root,report:path.join(root,'p1a-evidence.json')},null,2));console.log(JSON.stringify({directory:root,invariants}));
