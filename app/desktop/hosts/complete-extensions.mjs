import path from 'node:path';
import {createFriendExtensions} from '../friend-extensions.mjs';
import {createFriendWorldLauncher} from '../friend-world-launch.mjs';
import {createFriendActivities} from '../friend-activities.mjs';
import {createFriendQq} from '../friend-qq.mjs';
import {createRecallEmbedder} from '../../core/recall-embedding.mjs';

export function createCompleteFriendExtensions(options) {
  const {studio, root} = options;
  const resourcesPath = path.dirname(root);
  const embedder = createRecallEmbedder(resourcesPath, {
    execPath: path.join(resourcesPath, 'runtime', 'node', 'node.exe'),
    timeoutMs: 20000,
  });
  studio.recallLab.embedder = embedder;
  return createFriendExtensions({
    ...options,
    worldFactory: createFriendWorldLauncher,
    activitiesFactory: createFriendActivities,
    qqFactory: createFriendQq,
    recallWorker: embedder,
    resourcesPath,
    profileDirectory: options.paths.profile,
  });
}
