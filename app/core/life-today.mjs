// 「他的今天」：把已有的只读视图拼成一页，不新增任何记录。
// 时段只是按本机时间给界面的称呼，不代表他实际做了什么。

const DAY = 86_400_000;
const SHANGHAI = 8 * 3_600_000;
const ROLE_ID = /^[A-Za-z0-9_-]{1,100}$/u;
const TODAY_LIMIT = 12;

const PERIODS = Object.freeze([
  {until: 5, id: 'night', label: '深夜'},
  {until: 9, id: 'morning', label: '早上'},
  {until: 12, id: 'forenoon', label: '上午'},
  {until: 14, id: 'noon', label: '中午'},
  {until: 18, id: 'afternoon', label: '下午'},
  {until: 23, id: 'evening', label: '晚上'},
  {until: 24, id: 'night', label: '深夜'},
]);

const badArguments = () =>
  Object.assign(Error('请选择要查看今天的伙伴。'), {code: 'LIFE_TODAY_ARGUMENTS'});

export function dayPeriod(at) {
  const hour = new Date(at + SHANGHAI).getUTCHours();
  const {id, label} = PERIODS.find(period => hour < period.until);
  return {id, label, hour};
}

function validArgs(args) {
  return (
    !!args &&
    typeof args === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(args)) &&
    Reflect.ownKeys(args).length === 1 &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(args, 'roleId') ?? {}, 'value') &&
    typeof args.roleId === 'string' &&
    ROLE_ID.test(args.roleId)
  );
}

function whereabouts(home, roleId) {
  try {
    const {actor, rooms, places} = home.snapshot(roleId);
    const place = places.find(item => item.id === actor.place);
    const room = rooms.find(item => item.id === actor.room);
    return {place: actor.place, placeName: place?.name ?? null, room: actor.room, roomName: room?.name ?? null};
  } catch {
    return null;
  }
}

function awayVisit(homeAway, roleId) {
  try {
    const active = homeAway?.status()?.active;
    if (!active || active.roleId !== roleId) return null;
    return {id: active.id, startedAt: active.startedAt, days: active.days};
  } catch {
    return null;
  }
}

/**
 * @param {object} studio  Studio instance (reads db.now and home).
 * @param {{state: object, days: object, homeAway?: object}} services
 */
export function createLifeToday(studio, {state, days, homeAway} = {}) {
  if (typeof state?.view !== 'function' || typeof days?.view !== 'function')
    throw TypeError('今天视图需要生活状态和回顾服务。');
  return Object.freeze({
    view(args) {
      if (!validArgs(args)) throw badArguments();
      const {roleId} = args;
      const now = studio.db.now();
      const dayStart = Math.floor((now + SHANGHAI) / DAY) * DAY - SHANGHAI;
      const week = days.view({roleId, period: 'week'});
      const items = week.items.filter(item => item.at >= dayStart && item.at <= now).slice(0, TODAY_LIMIT);
      return {
        roleId,
        date: new Date(now + SHANGHAI).toISOString().slice(0, 10),
        period: dayPeriod(now),
        whereabouts: whereabouts(studio.home, roleId),
        away: awayVisit(homeAway, roleId),
        state: state.view({roleId}),
        items,
        empty: items.length === 0,
      };
    },
  });
}
