import test from 'node:test';
import assert from 'node:assert/strict';
import {createFriendPetModes} from '../desktop/friend-pets.mjs';

function fixture(t) {
  let quiet = false, main = true;
  const seen = [], settings = new Map(), ready = new Set(['desktop','native']);
  const studio = {closed:false, update(){seen.push('updated');}, db:{
    setting:(name, fallback) => settings.get(name) ?? fallback,
    setSetting:(name, value) => settings.set(name, value),
    assertWritable(){if(quiet)throw Object.assign(Error('只读'),{code:'SAFE_MODE'});},
  }};
  const window = {isDestroyed:()=>false, isVisible:()=>main, show(){main=true;}, hide(){main=false;}};
  const drivers = Object.fromEntries(['desktop','native','coop'].map(mode => {
    let visible = false;
    const driver = {fail:false, entered:null, hold:null,
      status:()=>({visible,open:visible}),
      async open(){
        assert(!Object.entries(drivers).some(([key, other]) => key!==mode && other.status().visible));
        driver.entered?.();
        if(driver.hold)await driver.hold;
        if(driver.fail)throw Error('合成外观故障');
        visible=true;seen.push('open:'+mode);return driver.status();
      },
      close(){visible=false;seen.push('close:'+mode);},
      dispose(){seen.push('dispose:'+mode);},
    };
    return [mode,driver];
  }));
  const pets = createFriendPetModes({studio,window,drivers,available:mode=>ready.has(mode)});
  t.after(()=>pets.close());
  return {pets,drivers,seen,ready,pause:()=>quiet=true};
}

test('one visible view follows the same toggle; selection persists independently of running state', async t => {
  const {pets,ready} = fixture(t);
  assert.equal(pets.status().selected,'desktop');
  assert.equal((await pets.open()).active,'desktop');
  assert.equal((await pets.select('native')).active,'native');
  assert.equal((await pets.stop()).active,null);
  assert.equal((await pets.open({hideMain:true})).active,'native');
  assert.equal(pets.status().mainVisible,false);
  assert.equal((await pets.stop()).mainVisible,true);
  await assert.rejects(pets.select('coop'),{code:'PET_MODE_UNAVAILABLE'});
  ready.delete('native');
  assert.equal((await pets.open()).active,'desktop');
  assert.equal(pets.status().selected,'native');
});

test('if an optional mode fails, keep the previous selected and visible view', async t => {
  const {pets,drivers,ready} = fixture(t);
  await pets.open();ready.add('coop');drivers.coop.fail=true;
  await assert.rejects(pets.select('coop'),/合成外观故障/);
  assert.equal(pets.status().selected,'desktop');
  assert.equal(pets.status().active,'desktop');
});

test('pause or exit while a view is opening closes the late view', async t => {
  const {pets,drivers,seen,pause} = fixture(t);
  const wait = Promise.withResolvers(), starting = Promise.withResolvers();
  drivers.native.hold=wait.promise;drivers.native.entered=starting.resolve;
  await pets.select('native');
  const open=pets.open();await starting.promise;
  pause();wait.resolve();
  await assert.rejects(open,{code:'SAFE_MODE'});
  assert(!drivers.native.status().visible);
  await pets.close();
  assert(seen.includes('dispose:native'));
  await assert.rejects(pets.open(),{code:'PET_CLOSED'});
});
