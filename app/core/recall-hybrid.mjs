// Ranking only. Callers supply candidates already checked for source and audience.
const words = new Intl.Segmenter('zh', {granularity: 'word'});
const normalize = value =>
  String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .slice(0, 2400);
const weak = new Set(
  '什么 哪个 哪些 哪儿 哪里 哪位 怎么 为什么 多少 几点 啥 之前 以前 先前 上次 当时 我们 你们 他们 记得 还记得 记忆 记录 事情 约定 安排 说过 说好 一起 一下 还是 希望 告诉 那个 这个 那次 这次 那条 这条 出门 东西 的话 来着 就是 到底 是否 能否 如何 the what which remember about you did was were'.split(
    ' '
  )
);
const topics = {
  walking: ['散步', '遛弯', '溜达', '遛达', '走走', '出去转转', '饭后走一圈', '散散步'],
  thermos: ['保温杯', '保温瓶', '热水瓶', '装热茶', '带热茶', '装热水', '保温壶'],
  plant: ['蓝雪花', '盆栽', '花盆', '那株植物', '小植物', '给花', '种花', '养花'],
  watering: ['浇水', '补水', '给花喝水', '浇一浇', '洒点水'],
  lighting: ['台灯', '桌灯', '那盏灯', '窗台的灯', '照明的东西', '玻璃边照明', '床头灯', '小夜灯'],
  rain: ['下雨', '飘雨', '雨天', '下小雨', '落雨', '雨点', '雨水'],
  birthday: ['生日', '生辰', '祝寿', '寿辰', '庆生'],
  signature: ['署名', '落款', '签名', '签名字', '结尾签', '信末写', '信末留名', '结尾写名字'],
  letter: ['回信', '信件', '那封信', '写信', '纸质信', '信纸'],
  cat: ['给猫', '猫咪', '小猫', '猫粮', '猫碗', '养猫'],
  dog: ['给狗', '小狗', '狗狗', '狗粮', '狗碗', '养狗'],
  postbox: ['邮筒', '邮桶', '寄信箱', '投信箱', '邮政信箱'],
  storage: ['收纳盒', '储物箱', '储藏箱', '收东西的盒子', '杂物盒'],
  supplies: ['备用电池', '备用电源', '替换电池', '备用电芯'],
  shopping: ['买菜', '菜市场', '早市', '趁早去采购'],
  copying: ['复印', '影印', '复印件', '复印一份'],
  key: ['钥匙', '门钥匙', '开锁的东西', '开门那把'],
};
const genericConcepts = new Set(['rain', 'letter']);
const timePattern = /(?:星期|礼拜|周)[一二三四五六日天](?:清早|清晨|早晨|早上|上午|中午|午后|下午|傍晚|晚上|夜里)?/gu;
const canonicalTime = value =>
  value
    .replace(/^(?:星期|礼拜)/u, '周')
    .replace('周天', '周日')
    .replace(/清早|清晨|早晨|早上/u, '上午')
    .replace('午后', '下午')
    .replace('夜里', '晚上');
const dates = value => [...new Set((value.match(timePattern) || []).map(canonicalTime))];
const coverage = (required, known) =>
  required.length === 0 || required.some(a => known.some(b => b === a || (a.length === 2 && b.startsWith(a))));
const isConflict = (a, b) =>
  a.some(x => b.some(y => x.slice(0, 2) !== y.slice(0, 2) || (x.length > 2 && y.length > 2 && x !== y)));
const facets = [
  [
    /谁(?:送|赠|给我的|给的|挑的|买的)|(?:哪位|什么人).{0,5}(?:送|给|买)|送(?:它|这个|那个)的人/u,
    /赠送|送给|是[^，。？?]{1,20}送的|[^，。？?]{1,12}给我的|[^，。？?]{1,12}买的/u,
  ],
  [/多少钱|卖多少|价格|花了多少|什么价/u, /[\d零一二三四五六七八九十百千万]+(?:\.\d+)?\s*(?:元|块钱|块|人民币)/u],
  [/什么颜色|哪种颜色|哪款颜色|什么色/u, /[红橙黄绿蓝紫黑白灰银金粉青棕褐米]色/u],
  [
    /放哪|挪到哪|挪去哪|收在哪里|搁.{0,4}哪[儿里]/u,
    /(?:放在|放进|挪到|挪去|移到|收到|存到|搁在|摆在|在)[^？?。！？]{1,24}(?:里|边|旁|上|下|间|层|柜|架|窗台|桌|抽屉|包)/u,
  ],
  [
    /几点|哪个时间点/u,
    /(?:[01]?\d|2[0-3])[:：]\d{2}|[一二三四五六七八九十两\d]{1,3}点(?:半|[一二三四五六七八九十\d]+分)?/u,
  ],
  [/署名|落款|签.{0,3}(?:啥|什么)|信末.{0,3}名字/u, /(?:署名|落款|签名|写作|签的是)[^？?。！？]{2,24}/u],
  [
    /什么牌子|哪个牌子|什么品牌|哪个品牌|什么型号|哪款型号/u,
    /(?:品牌是|牌子是|型号是|牌的|型号[:：])[^？?。！？]{1,24}|[a-zA-Z]+-?\d+[a-zA-Z0-9-]*/u,
  ],
  [
    /几号|哪一天|哪天|周几|星期几/u,
    /(?:周|星期|礼拜)[一二三四五六日天]|[\d一二三四五六七八九十]{1,3}月[\d一二三四五六七八九十]{1,3}(?:日|号)/u,
  ],
  [/什么材质|用什么做的|什么材料|哪种材质/u, /不锈钢|陶瓷|玻璃制|玻璃做的|塑料制|竹制|木制|棉质|亚麻|皮革/u],
];

export function isRecallQuestion(query) {
  const value = normalize(query);
  const asks = /[?？]|什么|哪个|哪儿|哪里|哪把|哪条|怎么|还是|还要|谁|多少|几点|几号|还会|要不要|有没有|吗$/u.test(
    value
  );
  const cue =
    /记得|记不记得|之前|先前|以前|上次|上回|当时|说好|约定|安排|来着|还要|回忆|那(?:封|盏|台|本|把|只|次|件事|条约定)/u.test(
      value
    );
  return (
    (asks &&
      (cue ||
        dates(value).length > 0 ||
        Object.values(topics).some(aliases => aliases.some(alias => value.includes(alias))))) ||
    /想起|回忆一下|查一下.{0,15}约定|帮我找.{0,15}记录|你记不记得/u.test(value)
  );
}

function features(text) {
  const value = normalize(text);
  const tokens = new Set();
  for (const part of words.segment(value)) {
    const word = part.segment;
    if (
      part.isWordLike &&
      Array.from(word).length >= 2 &&
      !weak.has(word) &&
      !/^[\d.]+$/u.test(word) &&
      !dates(word).length
    )
      tokens.add(word);
    if (tokens.size >= 60) break;
  }
  const concepts = Object.entries(topics)
    .filter(([, aliases]) => aliases.some(alias => value.includes(alias)))
    .map(([name]) => name);
  return {value, tokens: [...tokens], concepts, times: dates(value)};
}

function detailsSupported(required, body) {
  if (!required.length) return true;
  // The source must assert a value. A question or a speculative note is not an answer.
  const assertions = body.split(/[。！!?？\n]/u).filter(part => {
    const sentence = part.trim();
    return (
      sentence &&
      !/不知道|不清楚|待定|没记|没有记录|可能|似乎|猜|谁送|哪位|多少钱|什么颜色|放哪|挪到哪|挪去哪|几点|什么时间/u.test(
        sentence
      )
    );
  });
  // Detail values in question sentences cannot supply an affirmative answer.
  const stated = body.match(/[^。！？!?\n]+(?:[。！？!?\n]|$)/gu) || [];
  return required.every(pattern =>
    stated.some(
      line => !/[?？]/u.test(line) && assertions.includes(line.replace(/[。！!\n]$/u, '').trim()) && pattern.test(line)
    )
  );
}

export function isMemoryStatement(row) {
  const claim = row.memory.claim;
  return (
    row.kind === 'personal' &&
    !row.memory.webDerived &&
    claim?.kind === 'observation' &&
    claim.verification === 'observed_statement' &&
    !claim.operation
  );
}

const output = (decision, reason, items = [], options = [], choiceEvidence = []) => ({
  decision,
  reason,
  items,
  options,
  choiceEvidence,
});
const shortTime =
  /^(?:是)?(?:星期|礼拜|周)[一二三四五六日天](?:清早|清晨|早晨|早上|上午|中午|午后|下午|傍晚|晚上|夜里)?(?:的?那次)?[。!?]?$/u;

export function hybridRecall(records, rawQuery, {similarity = null, continued = null} = {}) {
  if (continued && isMemoryStatement(continued))
    return output('matched', 'matched', [{candidate: continued, method: 'time'}]);
  if (shortTime.test(normalize(rawQuery))) return output('clarify', 'no-match');
  if (!isRecallQuestion(rawQuery)) return output('background', 'scoped-history');
  const q = features(rawQuery);
  const explicit = /记得|先前|之前|上次|上回|以前|说过|当时|说好|来着|约定/u.test(q.value);
  const docs = records
    .filter(isMemoryStatement)
    .map(candidate => ({candidate, doc: features(candidate.memory.content), semantic: similarity?.(candidate.memory)}));
  const leaders = docs
    .filter(row => Number.isFinite(row.semantic))
    .sort((a, b) => b.semantic - a.semantic)
    .slice(0, 2);
  const needed = facets.filter(([pattern]) => pattern.test(q.value)).map(([, evidence]) => evidence);
  const idf = new Map(
    q.tokens.map(word => [
      word,
      Math.min(2.8, 1 + Math.log1p(docs.length / (1 + docs.filter(d => d.doc.value.includes(word)).length))),
    ])
  );
  const probable = [];
  for (const {candidate, doc, semantic} of docs) {
    if (
      (q.concepts.includes('dog') && doc.concepts.includes('cat') && !doc.concepts.includes('dog')) ||
      (q.concepts.includes('cat') && doc.concepts.includes('dog') && !doc.concepts.includes('cat'))
    )
      continue;
    const common = q.concepts.filter(name => doc.concepts.includes(name));
    const focal = common.filter(name => !genericConcepts.has(name));
    const literal = q.tokens.filter(word => doc.value.includes(word));
    const strength = literal.reduce((sum, word) => sum + (idf.get(word) || 0), 0);
    const topical =
      focal.length > 0 || literal.length >= 2 || (literal.length === 1 && Array.from(literal[0]).length >= 3);
    const runnerUp = leaders.find(row => row.candidate !== candidate)?.semantic ?? 0;
    const dense = Number.isFinite(semantic) && semantic >= 0.53 && (literal.length > 0 || focal.length > 0);
    const denseOnly = explicit && Number.isFinite(semantic) && semantic >= 0.62 && semantic - runnerUp >= 0.1;
    if (!topical && !dense && !denseOnly) continue;
    const score =
      3.25 * focal.length +
      common.length * 0.65 +
      Math.min(6, strength) +
      (dense || denseOnly ? 1.5 + 3 * Math.max(0, semantic - 0.53) : 0);
    const method =
      literal.length >= 2 || literal.some(word => Array.from(word).length >= 3)
        ? 'text'
        : focal.length
          ? 'concept'
          : 'embedding';
    probable.push({candidate, method, score, doc});
  }
  probable.sort(
    (a, b) =>
      b.score - a.score ||
      b.candidate.memory.recordedAt - a.candidate.memory.recordedAt ||
      a.candidate.memory.id.localeCompare(b.candidate.memory.id)
  );
  if (!probable.length) return output('clarify', 'no-match');
  const floor = probable[0].score * 0.61;
  const relevant = probable.filter(
    item => item.score >= floor && coverage(q.times, item.doc.times) && detailsSupported(needed, item.doc.value)
  );
  if (!relevant.length) return output('clarify', 'unknown-detail');
  const conflict = relevant.find(
    item =>
      item !== relevant[0] && relevant[0].score - item.score < 3 && isConflict(relevant[0].doc.times, item.doc.times)
  );
  if (conflict) {
    const first = relevant[0];
    const times = [...new Set([...first.doc.times, ...conflict.doc.times])];
    const paired = times.length === 2 && first.doc.times.length === 1 && conflict.doc.times.length === 1;
    return output('clarify', 'ambiguous', [], paired ? times : [], paired ? [first.candidate, conflict.candidate] : []);
  }
  // Keep one closest source for a precise query. Do not fill the budget with unrelated history.
  return output('matched', 'matched', [{candidate: relevant[0].candidate, method: relevant[0].method}]);
}
