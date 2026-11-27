import fs from 'node:fs';import path from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import {spawnSync} from 'node:child_process';import {createRequire} from 'node:module';
import {APP_VERSION,SCHEMA_VERSION} from '../core/schema.mjs';
if(APP_VERSION!=='0.3.1'||SCHEMA_VERSION!==3)throw new Error('本验证器固定对应 P1b 0.3.1 / schema 3');
const require=createRequire(import.meta.url),root=path.dirname(path.dirname(fileURLToPath(import.meta.url))),report=path.join(root,'reports/p1b-20261103');fs.mkdirSync(report,{recursive:true});
const guard=pathToFileURL(path.join(root,'test/offline-guard.mjs')).href,tests=fs.readdirSync(path.join(root,'test')).filter(f=>f.endsWith('.test.mjs')).sort().map(f=>'test/'+f);
for(const mode of ['node','electron']){
  const executable=mode==='electron'?require('electron'):process.execPath,guardDir=path.join(report,'network-guard-'+mode+'-'+Date.now()),env={...process.env,NODE_OPTIONS:'--import='+guard,COHABIT_GUARD_REPORT_DIR:guardDir};if(mode==='electron')env.ELECTRON_RUN_AS_NODE='1';else delete env.ELECTRON_RUN_AS_NODE;
  const result=spawnSync(executable,['--test','--test-reporter=tap',...tests],{cwd:root,env,windowsHide:true,encoding:'utf8',timeout:120000,maxBuffer:6*1024*1024});
  fs.writeFileSync(path.join(report,mode+'-tests.tap'),(result.stdout||'')+(result.stderr||''));const records=fs.existsSync(guardDir)?fs.readdirSync(guardDir).map(f=>JSON.parse(fs.readFileSync(path.join(guardDir,f),'utf8'))):[];
  fs.writeFileSync(path.join(report,mode+'-verification.json'),JSON.stringify({date:new Date().toISOString(),exitCode:result.status,tests,networkGuardRecords:records},null,2));console.log(mode+': '+(result.stdout||'').split('\n').filter(line=>/^# (tests|pass|fail|skipped|duration_ms)/.test(line)).join(' · '));
  if(result.error||result.status!==0||!records.length||records.some(r=>r.externalNetworkAttempts!==0))throw result.error||new Error(mode+' verification failed; see saved output');
}
const evidence=spawnSync(process.execPath,['test/generate-p1b-evidence.mjs'],{cwd:root,env:{...process.env,NODE_OPTIONS:'--import='+guard,COHABIT_GUARD_REPORT_DIR:path.join(report,'network-guard-evidence-'+Date.now())},windowsHide:true,encoding:'utf8',timeout:30000});fs.writeFileSync(path.join(report,'evidence-run.txt'),(evidence.stdout||'')+(evidence.stderr||''));if(evidence.status!==0)throw new Error('P1b evidence failed');console.log(evidence.stdout);
