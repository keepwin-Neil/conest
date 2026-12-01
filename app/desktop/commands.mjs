import {assertSafeModeCommand} from '../core/safe-mode.mjs';
import {assertContactRequest} from '../core/proactive-contact.mjs';
import {assertStoryRequest} from '../core/story-work.mjs';
import {createConversationCommands} from './commands/conversation.mjs';
import {createSocialCommands} from './commands/social.mjs';
import {createRuntimeModelCommands} from './commands/runtime-model.mjs';
import {createHomePluginCommands} from './commands/home-plugins.mjs';
import {createStudyBiliCommands} from './commands/study-bili.mjs';

// Native main validates frame origin and argument limits before dispatch.
export function createCommandDispatcher({studio, dialog, window, bili, continuity = null}) {
  const registry = Object.assign(
    Object.create(null),
    createConversationCommands({studio, dialog, window, continuity}),
    createSocialCommands({studio}),
    createRuntimeModelCommands({studio, dialog, window}),
    createHomePluginCommands({studio}),
    createStudyBiliCommands({studio, bili})
  );

  return async (action, args) => {
    try {
      const guard = () => assertSafeModeCommand(studio.db, action, args);
      guard();
      if (typeof action === 'string' && action.startsWith('contact.')) assertContactRequest(action.slice(8), args);
      if (typeof action === 'string' && action.startsWith('story.')) assertStoryRequest(action.slice(6), args);
      const handler = typeof action === 'string' ? registry[action] : null;
      if (!handler) throw new Error('暂不支持这个操作');
      const result = await handler(args, {guard});
      return {ok: true, value: result};
    } catch (e) {
      return {
        ok: false,
        ...(e?.code === 'SAFE_MODE' ? {code: 'SAFE_MODE'} : {}),
        error: String(e?.message || '操作未完成').slice(0, 300),
      };
    }
  };
}
