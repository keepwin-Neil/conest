import type {Component} from 'vue';
import {BookOpen, Bookmark, House, MessageCircle, Sparkles} from 'lucide-vue-next';
import type {LifeItemKind} from '@/types/life';

export interface LifeKindMeta {
  kind: LifeItemKind;
  label: string;
  icon: Component;
  /** CSS 颜色，用于时间线圆点与计数条。 */
  tint: string;
}

export const LIFE_KINDS: LifeKindMeta[] = [
  {kind: 'chat', label: '聊天', icon: MessageCircle, tint: 'var(--accent-primary)'},
  {kind: 'memory', label: '记忆', icon: Bookmark, tint: 'var(--status-ok)'},
  {kind: 'home', label: '家里', icon: House, tint: 'var(--accent-warm)'},
  {kind: 'story', label: '故事', icon: BookOpen, tint: 'var(--status-warn)'},
  {kind: 'simulation', label: '日常', icon: Sparkles, tint: 'var(--ink-secondary)'},
];

const BY_KIND = new Map(LIFE_KINDS.map(meta => [meta.kind, meta]));

export function lifeKindMeta(kind: string): LifeKindMeta {
  return BY_KIND.get(kind as LifeItemKind) ?? LIFE_KINDS[4];
}
