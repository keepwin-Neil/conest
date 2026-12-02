import {createFriendExtensions} from './friend-extensions.mjs';
import {startReview} from './review-main.mjs';
import {createFriendWorldLauncher} from './friend-world-launch.mjs';
import path from 'node:path';
import {createFriendActivities} from './friend-activities.mjs';
import {createFriendQq} from './friend-qq.mjs';
import {createRecallEmbedder} from '../core/recall-embedding.mjs';

startReview({
  createExtensions(options) {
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
  },
});
