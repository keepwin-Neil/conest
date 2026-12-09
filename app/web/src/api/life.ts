import type {StudioIpcAction, StudioIpcArgs} from '../../../desktop/ipc/studio-api';
import type {LifeDaysPeriod, LifeDaysView, LifeJourney, LifeToday} from '@/types/life';
import {StudioClientError, invokeStudio} from './studio';

/*
 * life.today.view / life.journey.view 由核心「一生」能力提供。
 * 在 studio-api.d.ts 尚未包含这两个动作的分支上，这里按字符串调用，
 * 返回值由 types/life.ts 约束；核心合入后可以去掉这层转换。
 */
async function invokeLife<T>(action: string, args: Record<string, unknown>): Promise<T> {
  const value = await invokeStudio(action as StudioIpcAction, args as StudioIpcArgs<StudioIpcAction>);
  return value as unknown as T;
}

export function fetchLifeToday(roleId: string): Promise<LifeToday> {
  return invokeLife<LifeToday>('life.today.view', {roleId});
}

export function fetchLifeDays(roleId: string, period: LifeDaysPeriod, offset: number): Promise<LifeDaysView> {
  return invokeLife<LifeDaysView>('life.days.view', {roleId, period, offset});
}

export function fetchLifeJourney(roleId: string): Promise<LifeJourney> {
  return invokeLife<LifeJourney>('life.journey.view', {roleId});
}

const LOCKED_CODES = new Set(['REVIEW_COMMAND']);

/** 当前档位没有开放 life.* 时返回 true，界面据此显示「未开放」而不是报错。 */
export function isLifeLocked(error: unknown): boolean {
  if (!(error instanceof StudioClientError)) return false;
  if (error.code && LOCKED_CODES.has(error.code)) return true;
  return /未开放|暂不支持这个操作/u.test(error.message);
}
