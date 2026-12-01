import {createFriendExtensions} from './friend-extensions.mjs';
import {startReview} from './review-main.mjs';
import {createFriendWorldLauncher} from './friend-world-launch.mjs';
import {NativeCompanion, resolvePackagedNativePython} from './native-companion.mjs';
import {CoopMotionWindow} from './coop-motion-window.mjs';
import {createFriendPetModes, readFriendCoopKit} from './friend-pets.mjs';
import path from 'node:path';
import {createFriendActivities} from './friend-activities.mjs';
import {createFriendQq} from './friend-qq.mjs';
import {createRecallEmbedder} from '../core/recall-embedding.mjs';

startReview({
  createExtensions(options) {
    const {studio, window, root, integration, pets} = options;
    const resourcesPath = path.dirname(root);
    const pythonPath = path.join(resourcesPath, 'native-companion', 'runtime', 'python.exe');
    const native = new NativeCompanion(studio, window, root, {integrationState: integration, pythonPath});
    const kitBytes = readFriendCoopKit(process.env.LOCALAPPDATA);
    let petModes;
    const coop = kitBytes
      ? new CoopMotionWindow(studio, window, root, {
          integrationState: integration,
          kitBytes,
          switchNative: () => petModes.select('native'),
        })
      : null;
    const available = mode => {
      if (mode === 'desktop') return true;
      if (mode === 'coop') return !!coop;
      try {
        return !!resolvePackagedNativePython(path.join(resourcesPath, 'native-companion', 'bridge.py'), pythonPath);
      } catch {
        return false;
      }
    };
    petModes = createFriendPetModes({studio, window, drivers: {desktop: pets, native, coop}, available});
    pets.modeController = petModes;
    const embedder = createRecallEmbedder(resourcesPath, {
      execPath: path.join(resourcesPath, 'runtime', 'node', 'node.exe'),
      timeoutMs: 20000,
    });
    studio.recallLab.embedder = embedder;
    return createFriendExtensions({
      ...options,
      petModes,
      worldFactory: createFriendWorldLauncher,
      activitiesFactory: createFriendActivities,
      qqFactory: createFriendQq,
      recallWorker: embedder,
      resourcesPath,
      profileDirectory: options.paths.profile,
    });
  },
});
