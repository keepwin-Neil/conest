import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {acquireExecutionLock} from '../core/executor-lock.mjs';
const root=process.cwd(),report=path.join(root,'reports/contact-20261107');
fs.mkdirSync(report,{recursive:true});
const profile=fs.mkdtempSync(path.join(report,'native-')),packaged=process.argv.includes('--packaged');
for(const phase of ['seed','reopen']){
  const env={...process.env,COHABIT_DATA_DIR:profile,PET_PHASE:phase,PET_PACKAGED:packaged?'1':'0'};delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;
  const r=spawnSync(createRequire(import.meta.url)('electron'),['test/pet-desktop-worker.mjs'],{cwd:root,env,windowsHide:true,encoding:'utf8',timeout:90000});
  fs.writeFileSync(path.join(report,(packaged?'packaged':'source')+'-pets-'+phase+'.log'),r.stdout+r.stderr);
  assert.equal(r.status,0,r.error?.message||r.stderr);
  const result=JSON.parse(fs.readFileSync(path.join(report,(packaged?'packaged':'source')+'-pets-'+phase+'.json')));
  assert(result.ok,JSON.stringify(result.events.at(-1)));console.log(phase,result.events.length);
  const lock=acquireExecutionLock(path.join(profile,'library'));lock.close();
}
