/**
 * Vue Router 路由配置
 */
import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'Main',
    component: () => import('../views/MainView.vue'),
  },
  {
    path: '/settings',
    name: 'Settings',
    component: () => import('../views/SettingsView.vue'),
  },
  {
    path: '/ssl-errors',
    name: 'SslErrors',
    component: () => import('../views/SslErrorView.vue'),
  },
  // 新增：Diff 对比页面
  {
    path: '/diff',
    name: 'DiffView',
    component: () => import('../views/DiffView.vue'),
    meta: { keepAlive: true }
  },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
})

export default router
