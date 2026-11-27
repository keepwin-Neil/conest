import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {createRequire} from 'node:module';import {acquireExecutionLock} from '../core/executor-lock.mjs';
const report=path.resolve('reports/contact-20261107'),packaged=process.argv.includes('--packaged'),prefix=packaged?'packaged':'source';fs.mkdirSync(report,{recursive:true});const profile=fs.mkdtempSync(path.join(report,'native-'));
for(const phase of ['seed','reopen']){
  const env={...process.env,COHABIT_DATA_DIR:profile,CONTACT_PHASE:phase,CONTACT_PACKAGED:packaged?'1':'0'};delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;
  const r=spawnSync(createRequire(import.meta.url)('electron'),['test/contact-desktop-worker.mjs'],{cwd:process.cwd(),env,encoding:'utf8',windowsHide:true,timeout:60000});
  fs.writeFileSync(path.join(report,prefix+'-contact-'+phase+'.log'),r.stdout+r.stderr);assert.equal(r.status,0,r.error?.message||r.stderr);
  const result=JSON.parse(fs.readFileSync(path.join(report,prefix+'-contact-'+phase+'.json'))),exit=JSON.parse(fs.readFileSync(path.join(report,prefix+'-contact-'+phase+'-exit.json')));
  assert(result.ok);assert.equal(exit.windows,0);assert.equal(exit.external.length,0);const lock=acquireExecutionLock(path.join(profile,'library'));lock.close();console.log(prefix,phase,result.events.length,result.notification);
}
