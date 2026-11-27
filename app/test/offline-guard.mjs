import fs from 'node:fs';import path from 'node:path';import http from 'node:http';import https from 'node:https';import net from 'node:net';import tls from 'node:tls';import {syncBuiltinESMExports} from 'node:module';
let attempts=0;
const deny=()=>{attempts++;throw new Error('P0 verification blocks all external network connections');};
globalThis.fetch=deny;for(const m of[http,https]){m.request=deny;m.get=deny;}net.connect=deny;net.createConnection=deny;tls.connect=deny;syncBuiltinESMExports();
if(process.env.COHABIT_GUARD_REPORT_DIR)process.on('exit',()=>{try{const dir=process.env.COHABIT_GUARD_REPORT_DIR;fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,process.pid+'.json'),JSON.stringify({pid:process.pid,node:process.version,electron:process.versions.electron||null,externalNetworkAttempts:attempts}));}catch{}});
