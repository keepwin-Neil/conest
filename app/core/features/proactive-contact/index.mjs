import {ProactiveContact} from '../../proactive-contact.mjs';
import {contactInstruction} from '../../contact-answer.mjs';

export const proactiveContactFeature = {
  id: 'proactive-contact',
  property: 'contacts',
  createService: ({studio}) => new ProactiveContact(studio),
  turnHooks(contacts) {
    return {
      onUserActivity(ctx) {
        contacts.userActivity(ctx.roleId);
      },
      beforeTurn(ctx) {
        if (ctx.inputRecord.action !== 'contact_proposal') return;
        contacts.guard(ctx.task);
        ctx.contact = true;
        ctx.skipUserMessage = true;
        ctx.skipLocalReply = true;
        ctx.completeTaskOnCommit = true;
        ctx.requireAbortWait = true;
        ctx.logKind = 'contact-proposal';
        ctx.logDetail = '已处理本次联系机会';
      },
      buildContext(ctx) {
        if (!ctx.contact || !ctx.messages.length) return;
        ctx.messages[ctx.messages.length - 1].content = contactInstruction(ctx.inputRecord.contactEvent.id);
      },
      beforeSubmit(ctx) {
        if (ctx.contact) contacts.guard(ctx.task);
      },
      validateResponse(ctx) {
        if (ctx.contact) contacts.guard(ctx.task);
      },
      commitTurn(ctx) {
        if (ctx.contact) contacts.adopt(ctx.task, ctx.context.id, ctx.result.answer);
      },
    };
  },
  onScopeChange(contacts, scope) {
    contacts.fence(scope);
  },
  onShutdown(contacts) {
    contacts.stop();
  },
};
