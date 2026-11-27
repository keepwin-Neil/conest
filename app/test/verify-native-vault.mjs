import './offline-guard.mjs';
import {app,safeStorage} from 'electron';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import assert from 'node:assert/strict';
import {createProtectedVault} from '../desktop/credential-vault.mjs';import {Studio} from '../core/service.mjs';
const reports=fileURLToPath(new URL('../reports/p1a-20261102/',import.meta.url));fs.mkdirSync(reports,{recursive:true});const profile=fs.mkdtempSync(path.join(reports,'native-vault-'));app.setPath('userData',profile);
app.whenReady().then(async()=>{let studio,calls=0;const record={date:new Date().toISOString(),profile,electron:process.versions.electron,node:process.version,syntheticOnly:true,realModelCalls:0,realQqSends:0,checks:[]};
try{
  const vault=createProtectedVault(safeStorage,()=>studio.db);studio=new Studio({directory:path.join(profile,'library'),vault,model:async()=>{calls++;throw new Error('Model must not be called');}});
  for(const name of ['A','B','C']){const role=studio.db.saveRole({name:'本机加密测试 '+name}),key='SYNTHETIC_NATIVE_CREDENTIAL_'+name;await studio.saveModel({roleId:role.id,baseUrl:'https://example.invalid/v1',model:'synthetic-'+name,key});
    const ref=studio.db.modelConfig(role.id).credentialRef,protectedValue=studio.db.setting('secret:'+ref),check=await studio.checkCredential(role.id);
    assert.equal(check.readable,true);assert.equal(await vault.get(ref),key);assert.equal(protectedValue.includes(key),false);assert.equal(JSON.stringify(studio.snapshot()).includes(key),false);record.checks.push({roleId:role.id,encryptedRoundTrip:true,statusOnly:true});}
  assert.equal(calls,0);record.passed=true;
}catch(e){record.passed=false;record.error=e.message;process.exitCode=1;}finally{if(studio){studio.shutdown();studio.db.close();}fs.writeFileSync(path.join(reports,'native-vault-verification.json'),JSON.stringify(record,null,2));console.log(JSON.stringify({passed:record.passed,roles:record.checks.length,error:record.error}));app.exit(record.passed?0:1);}
});
