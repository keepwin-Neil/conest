import {createRouter, createWebHashHistory, type RouteRecordRaw} from 'vue-router';
import HomeView from '@/views/HomeView.vue';
import LifeView from '@/views/LifeView.vue';
import MemoryView from '@/views/MemoryView.vue';
import SettingsView from '@/views/SettingsView.vue';
import SpatialWorkspace from '@/views/SpatialWorkspace.vue';
import TodayView from '@/views/TodayView.vue';

declare module 'vue-router' {
  interface RouteMeta {
    /** 左侧导航高亮哪一项：today / life / chat / memory / home / settings */
    section?: string;
  }
}

const chat = {component: SpatialWorkspace, meta: {section: 'chat'}};
const settings = {component: SettingsView, meta: {section: 'settings'}};

const routes: RouteRecordRaw[] = [
  {path: '/', redirect: '/today'},
  {path: '/today', name: 'today', component: TodayView, meta: {section: 'today'}},
  {path: '/life', name: 'life', component: LifeView, meta: {section: 'life'}},
  {path: '/chat', name: 'chat', ...chat},
  {path: '/memory', name: 'memory', component: MemoryView, meta: {section: 'memory'}},
  {path: '/home', name: 'home', component: HomeView, meta: {section: 'home'}},
  /* 旧深链与桌面宿主导航保持可用 */
  {path: '/family', redirect: '/home'},
  {path: '/roles', redirect: '/home'},
  {path: '/groups', name: 'groups', ...chat},
  {path: '/story', name: 'story', ...chat},
  {path: '/study', name: 'study', ...chat},
  {path: '/bili', name: 'bili', ...chat},
  {path: '/settings', name: 'settings', ...settings},
  {path: '/contacts', name: 'contacts', ...settings},
  {path: '/accounts', name: 'accounts', ...settings},
  {path: '/runtime', name: 'runtime', ...settings},
  {path: '/:pathMatch(.*)*', redirect: '/today'},
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
});
