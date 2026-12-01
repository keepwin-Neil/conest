import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const selectionKey = 'friend.pet.mode.v1';
const modes = ['desktop', 'native', 'coop'];
const coopFiles = Object.freeze({
  'kit/body.js': '679bcddc1a36a614156f96fb71b21760c52be8827a8f5e76fd77c07c30a4b44d',
  'kit/rig.js': '9751ad311707423a0899c4f45a412d1496173fda7c0a1c694546125c4f6ad00b',
});
const error = (code, message) => Object.assign(Error(message), {code});

// Optional, read-only integration with the two known files of the local
// official Coopanion installation. The bytes are never copied into this app's
// package. Only the trusted host chooses this directory and accepted hashes.
export function readFriendCoopKit(localAppData) {
  if (!localAppData || !path.isAbsolute(localAppData)) return null;
  try {
    const kit = path.join(
      localAppData,
      'Programs',
      'Coopanion',
      'resources',
      'app',
      'node_modules',
      'cortico-world-desktop-pet',
      'web'
    );
    const files = new Map();
    for (const [name, expected] of Object.entries(coopFiles)) {
      const file = path.join(kit, name),
        details = fs.lstatSync(file);
      if (
        !details.isFile() ||
        details.nlink !== 1 ||
        details.size > 128 * 1024 ||
        path.relative(file, fs.realpathSync.native(file)) !== ''
      )
        return null;
      const bytes = fs.readFileSync(file);
      if (createHash('sha256').update(bytes).digest('hex') !== expected) return null;
      files.set(name, bytes);
    }
    return files;
  } catch {
    return null;
  }
}

/** Serialize the three views of the one desktop partner, not three actors. */
export function createFriendPetModes({studio, window, drivers, available}) {
  let tail = Promise.resolve(),
    closing = false,
    closingPromise;
  const getSelection = () => {
    const saved = studio.db.setting(selectionKey, 'desktop');
    return modes.includes(saved) ? saved : 'desktop';
  };
  const current = () => modes.find(mode => drivers[mode]?.status().visible) ?? null;
  const ready = mode => !!(drivers[mode] && available(mode));
  const notify = () => {
    if (!closing && !studio.closed) studio.update();
  };
  const assertOpen = () => {
    if (closing || studio.closed) throw error('PET_CLOSED', '桌面伙伴正在关闭。');
  };

  function enqueue(operation) {
    const pending = tail.then(async () => {
      assertOpen();
      return operation();
    });
    tail = pending.catch(() => {});
    return pending;
  }

  function status() {
    const active = current();
    const selected = getSelection();
    return {
      selected,
      active,
      visible: !!active,
      open: modes.some(mode => !!drivers[mode]?.status().open),
      mainVisible: !window.isDestroyed() && window.isVisible(),
      available: Object.fromEntries(modes.map(mode => [mode, ready(mode)])),
    };
  }

  async function show(mode, restore = false) {
    if (!ready(mode)) throw error('PET_MODE_UNAVAILABLE', '该桌宠模式暂未就绪，请在设置的「接入」里选择其他模式。');
    const old = current();
    for (const other of modes) {
      if (other !== mode && drivers[other]?.status().open) await drivers[other].close();
    }
    assertOpen();
    studio.db.assertWritable('显示桌面伙伴');
    try {
      const driver = drivers[mode];
      const result = await (restore && driver.restore ? driver.restore() : driver.open());
      if (!result?.visible) throw error('PET_START', '桌面伙伴未确认显示，请再试一次。');
      try {
        assertOpen();
        studio.db.assertWritable('显示桌面伙伴');
      } catch (cause) {
        await driver.close();
        throw cause;
      }
    } catch (cause) {
      // A failed switch is not an appearance change. Restore the previous view.
      if (!closing && old && old !== mode && ready(old)) {
        try {
          studio.db.assertWritable('恢复原桌宠外观');
          await drivers[old].open();
        } catch {
          /* The original failure remains visible. */
        }
      }
      notify();
      throw cause;
    }
  }

  function open({restore = false, hideMain = false} = {}) {
    return enqueue(async () => {
      studio.db.assertWritable('打开桌面伙伴');
      const selected = getSelection();
      await show(ready(selected) ? selected : 'desktop', restore);
      if (hideMain && current() && !window.isDestroyed()) window.hide();
      notify();
      return status();
    });
  }

  function select(mode) {
    return enqueue(async () => {
      studio.db.assertWritable('切换桌面伙伴');
      if (!modes.includes(mode) || !ready(mode)) throw error('PET_MODE_UNAVAILABLE', '桌宠模式暂未就绪。');
      if (current() && current() !== mode) await show(mode);
      assertOpen();
      studio.db.assertWritable('切换桌面伙伴');
      studio.db.setSetting(selectionKey, mode);
      notify();
      return status();
    });
  }

  async function hideAll() {
    const results = await Promise.allSettled(modes.map(mode => Promise.resolve().then(() => drivers[mode]?.close())));
    if (!closing && !window.isDestroyed() && !window.isVisible()) window.show();
    const result = results.find(item => item.status === 'rejected');
    if (result) throw result.reason;
  }

  function stop() {
    return enqueue(async () => {
      await hideAll();
      notify();
      return status();
    });
  }

  function close() {
    if (!closingPromise) {
      closing = true;
      const stopNow = hideAll();
      closingPromise = Promise.allSettled([stopNow, tail]).then(async results => {
        // Finish a driver that may have been starting when shutdown began.
        await hideAll();
        for (const mode of ['coop', 'native']) drivers[mode]?.dispose();
        const errorResult = results.find(item => item.status === 'rejected');
        if (errorResult) throw errorResult.reason;
      });
    }
    return closingPromise;
  }

  return Object.freeze({status, open, select, stop, close});
}
