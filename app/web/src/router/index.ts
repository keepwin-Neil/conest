import {createRouter, createWebHashHistory, type RouteRecordRaw} from 'vue-router';

const routes: RouteRecordRaw[] = [
  {path: '/', redirect: '/home'},
  {path: '/family', redirect: '/home'},
  {
    path: '/home',
    name: 'home',
    component: () => import('@/views/HomeView.vue'),
    meta: {title: '家庭客厅', eyebrow: 'HOME LIVING ROOM'},
  },
  {
    path: '/roles',
    name: 'roles',
    component: () => import('@/views/RolesView.vue'),
    meta: {title: '伙伴们', eyebrow: 'COMPANIONS & PERSONA'},
  },
  {
    path: '/chat',
    name: 'chat',
    component: () => import('@/views/ChatView.vue'),
    meta: {title: '单独聊天', eyebrow: 'PRIVATE CONVERSATION'},
  },
  {
    path: '/memory',
    name: 'memory',
    component: () => import('@/views/MemoryView.vue'),
    meta: {title: '记忆书架', eyebrow: 'VERIFIED MEMORY SHELF'},
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('@/views/SettingsView.vue'),
    meta: {title: '模型与用量', eyebrow: 'MODEL & CREDENTIALS'},
  },
  {
    path: '/runtime',
    name: 'runtime',
    component: () => import('@/views/RuntimeView.vue'),
    meta: {title: '运行与安全维护', eyebrow: 'RUNTIME & DATA SAFETY'},
  },
  {
    path: '/slice/:sliceId',
    name: 'slice',
    component: () => import('@/views/SliceOverviewView.vue'),
    meta: {title: '扩展模块', eyebrow: 'FEATURE SLICE'},
  },
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
});
