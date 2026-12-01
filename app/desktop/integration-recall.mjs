import {transaction} from '../core/role-models.mjs';
import {prepareRehearsal, rehearsalModel} from './integration-profile.mjs';

const KEY = 'desktop.integration.recall.fixture.v1';
const walk = '周日一起散步时带上蓝色保温杯。';
const facts = [
  walk,
  '下雨先将窗台的灯挪到柜子里。',
  '生日回信里署名「月牙」。',
  '出门前给猫换水，备用水放门边。',
  '周一：给蓝雪花浇水前先摸土，土干了再浇。',
  '周四：给蓝雪花浇水前先看天，预报有雨就先等一等。',
  '备用电池放在玄关收纳盒里。',
  '看展的门票放在书柜第二层。',
  '自行车轮胎没气就用修补套件，骑车前检查胎压。',
];

export async function prepareRecallLab(studio) {
  await prepareRehearsal(studio, {storyOnly: true});
  if (studio.db.setting(KEY)) return;
  transaction(studio.db.db, () => {
    const roleId = studio.family.record().members.find(member => member.key === 'fish').id;
    const room = 'desktop';
    const {work} = studio.story.view({roleId});
    if (work && !work.userPaused)
      studio.story.control({roleId, storyId: work.id, expectedVersion: work.version, userPaused: true});
    for (const content of facts) {
      const sourceId = studio.db.addMessage(roleId, room, 'user', content);
      studio.saveMemory({roleId, room, sourceId, content, kind: 'observation'});
    }
    const mom = studio.family.record().members.find(member => member.key === 'mom').id;
    const other = '周日一起散步时给妈妈带橙色保温杯。';
    const sourceId = studio.db.addMessage(mom, room, 'user', other);
    studio.saveMemory({roleId: mom, room, sourceId, content: other, kind: 'observation'});
    if (!studio.db.memories(roleId, room).some(entry => entry.content === walk)) throw Error('演练档缺少散步原话。');
    studio.db.setSetting(KEY, true);
  });
}

export async function recallRehearsalModel(args) {
  const {recallCue, messages, signal, beforeSubmit} = args;
  if (!recallCue) return rehearsalModel(args);
  signal?.throwIfAborted();
  beforeSubmit();
  let answer = '这是一句本机演练回应。';
  if (recallCue.decision === 'matched') {
    const rows = String(messages[0]?.content)
      .split('\n')
      .filter(line => line.startsWith('{"性质":'))
      .map(line => JSON.parse(line));
    const record = rows.find(
      row =>
        row.检索性质 &&
        row.检索性质 !== '近期补齐（本轮无匹配）' &&
        row.性质?.startsWith('交流观察') &&
        typeof row.内容 === 'string'
    );
    answer = record ? '这轮找到了这条原话：' + record.内容 : '这轮有相关线索。你想核对哪条原话？';
  } else if (recallCue.decision === 'clarify') {
    if (recallCue.reason === 'ambiguous' && recallCue.options?.length === 2) {
      answer = `你是问${recallCue.options[0]}还是${recallCue.options[1]}的约定？`;
    } else if (recallCue.reason === 'unknown-detail') {
      answer = '我找到了相关话题，手头的原话没写你问的细节。你记得别的线索吗？';
    } else {
      answer = '这轮还没翻到对应的原话。你记得是哪件事，或者哪一天吗？';
    }
  }
  return {answer, usage: {prompt_tokens: 0, completion_tokens: 0}, reportedModel: '本机召回演练'};
}
