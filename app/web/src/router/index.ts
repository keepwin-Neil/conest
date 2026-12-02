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
    path: '/story',
    name: 'story',
    component: () => import('@/views/StoryView.vue'),
    meta: {title: '故事工坊', eyebrow: 'STORY CO-CREATION'},
  },
  {
    path: '/groups',
    name: 'groups',
    component: () => import('@/views/GroupsView.vue'),
    meta: {title: '共同空间', eyebrow: 'SHARED SPACES'},
  },
  {
    path: '/study',
    name: 'study',
    component: () => import('@/views/StudyView.vue'),
    meta: {title: '网页阅读', eyebrow: 'WEB STUDY & PLANS'},
  },
  {
    path: '/bili',
    name: 'bili',
    component: () => import('@/views/BiliView.vue'),
    meta: {title: 'B 站窗口', eyebrow: 'BILIBILI VISUAL WINDOW'},
  },
  {
    path: '/contacts',
    name: 'contacts',
    component: () => import('@/views/ContactsView.vue'),
    meta: {title: '主动联系', eyebrow: 'PROACTIVE CONTACT'},
  },
  {
    path: '/accounts',
    name: 'accounts',
    component: () => import('@/views/AccountsView.vue'),
    meta: {title: 'QQ 接入', eyebrow: 'ONEBOT 11 CHANNEL'},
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
];

export const router = createRouter({
  history: createWebHashHistory(),
  routes,
});
