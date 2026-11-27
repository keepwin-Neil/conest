import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';

const script=fileURLToPath(import.meta.url),project=fileURLToPath(new URL('../',import.meta.url));
const stage=path.join(project,'reports/home-theme-20261108/native');
const asar=path.join(project,'release-home-theme-beta1/CohabitStudio-win32-x64/resources/app.asar');
const resources=['home-theme.css','art/home-doorway.webp','art/home-mom.webp','art/home-dragon.webp','art/home-fish.webp'];
const version='0.24.0-beta.1';

async function worker(profile,mode) {
  assert(path.resolve(profile).startsWith(stage+path.sep));
  const {app,BrowserWindow,net}=await import('electron');
  process.env.COHABIT_DATA_DIR=profile;
  if (mode==='offline') process.argv.push('--offline-demo');
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-background-networking');
  app.commandLine.appendSwitch('host-resolver-rules','MAP * ~NOTFOUND');
  const external=[];
  globalThis.fetch=async url=>{external.push(String(url));throw Error('External requests are disabled in this synthetic test');};
  const report=path.join(stage,mode+'.json'),result={mode,passed:false,external,physicalActions:0};
  app.on('browser-window-created',(_event,w)=>{w.hide();w.show=()=>{};w.showInactive=()=>{};});
  app.once('browser-window-created',(_event,main)=>{
    main.webContents.once('did-finish-load',()=>void (async()=>{
      const js=code=>main.webContents.executeJavaScript(code);
      const invoke=async(action,args={})=>{
        const r=await js('window.studio.invoke('+JSON.stringify(action)+','+JSON.stringify(args)+')');
        assert(r.ok,r.error);return r.value;
      };
      const until=async(code)=>{
        for(let i=0;i<170;i++){const r=await js(code);if(r)return r;await new Promise(resolve=>setTimeout(resolve,30));}
        throw Error('Native renderer did not reach '+code);
      };
      try {
        await until("document.querySelectorAll('#nav [data-view]').length===13");
        const snapshot=await invoke('snapshot');
        assert.equal(snapshot.offline?.profile,mode==='offline');
        const status=await invoke('maintenance.status');
        assert.equal(status.appVersion,version);
        assert.equal(status.schemaVersion,12);
        const loaded=[];
        for(const file of resources) {
          const response=await net.fetch('cohabit://app/'+file);
          assert.equal(response.status,200);
          const bytes=new Uint8Array(await response.arrayBuffer());
          assert(bytes.length>100);
          if(file.endsWith('.webp')) {
            assert.equal(Buffer.from(bytes.subarray(0,4)).toString(),'RIFF');
            assert.equal(Buffer.from(bytes.subarray(8,12)).toString(),'WEBP');
          }
          loaded.push({file,bytes:bytes.length});
        }
        assert.equal((await net.fetch('cohabit://app/art/not-whitelisted.webp')).status,404);
        assert.equal(await js("getComputedStyle(document.querySelector('.navigation-group')).display"),'grid');
        if(mode==='normal') {
          await until("document.querySelectorAll('.home-figure.portrait-loaded').length===3&&document.querySelector('.home-room-art')?.naturalWidth>0");
          assert.equal(main.webContents.getURL(),'cohabit://app/#family');
          assert(await js("document.querySelector('.home-conversation').compareDocumentPosition(document.querySelector('.family-notebook'))&Node.DOCUMENT_POSITION_FOLLOWING"));
          await js("document.querySelector('.home-jump').click()");
          assert(await js("document.activeElement.matches('.family-composer textarea')"));
          const family=await invoke('family.view',{mode:'preview'});
          await js("(() => { const input=document.querySelector('.family-composer textarea'); input.value='这是隔离的本机试聊。'; input.dispatchEvent(new Event('input')); document.querySelector('.family-composer button.primary').click(); })()");
          await until("document.querySelectorAll('.family-line').length>=2");
          for(const member of family.members) assert.deepEqual(await invoke('model.requests',{roleId:member.id}),[]);
        } else {
          assert.equal(snapshot.offline.active,true);
          assert.equal(main.webContents.getURL(),'cohabit://app/');
        }
        assert.deepEqual(external,[]);
        Object.assign(result,{passed:true,version:snapshot.appVersion||status.appVersion,url:main.webContents.getURL(),loaded,offline:!!snapshot.offline?.profile,realModelCalls:0});
      } catch(e) {
        result.error=e.stack;console.error(e);process.exitCode=1;
      } finally {
        fs.writeFileSync(report,JSON.stringify(result,null,2)+'\n');
        main.close();
      }
    })());
  });
  app.on('will-quit',()=>fs.writeFileSync(path.join(stage,mode+'-exit.json'),JSON.stringify({windows:BrowserWindow.getAllWindows().length,external})));
  await import(pathToFileURL(path.join(asar,'desktop/main.mjs')));
}

function verify() {
  fs.mkdirSync(stage,{recursive:true});
  const electron=createRequire(import.meta.url)('electron');
  for(const mode of ['normal','offline']) {
    const env={...process.env};
    delete env.ELECTRON_RUN_AS_NODE;delete env.NODE_OPTIONS;
    const profile=fs.mkdtempSync(path.join(stage,'fixture-'+mode+'-'));
    const r=spawnSync(electron,[script,'worker',profile,mode],{
      cwd:project,env,encoding:'utf8',windowsHide:true,timeout:45000
    });
    fs.writeFileSync(path.join(stage,mode+'.log'),r.stdout+r.stderr);
    assert.equal(r.status,0,r.error?.message||r.stderr);
    const result=JSON.parse(fs.readFileSync(path.join(stage,mode+'.json')));
    assert(result.passed,result.error);
    const exit=JSON.parse(fs.readFileSync(path.join(stage,mode+'-exit.json')));
    assert.equal(exit.windows,0);assert.deepEqual(exit.external,[]);
    console.log(mode+': five actual assets, intended startup and clean exit verified');
  }
}

if(process.argv[2]==='worker') await worker(...process.argv.slice(3));
else verify();
