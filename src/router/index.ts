import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'

import AdminLayout from '@/layouts/AdminLayout.vue'
import FeaturePending from '@/components/FeaturePending.vue'
import NestStatusView from '@/views/NestStatusView.vue'
import { useUserStore } from '@/stores/user'

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { title: '登录', public: true },
  },
  {
    path: '/',
    component: AdminLayout,
    redirect: '/overview',
    children: [
      {
        path: 'overview',
        name: 'overview',
        component: NestStatusView,
        meta: { title: '机巢状态', standalone: true },
      },
      {
        path: 'config/camera',
        name: 'config-camera',
        component: () => import('@/views/ConfigView.vue'),
        meta: { title: '摄像头', section: 'camera' },
      },
      {
        path: 'config/plc',
        name: 'config-plc',
        component: () => import('@/views/ConfigView.vue'),
        meta: { title: 'PLC', section: 'plc' },
      },
      {
        path: 'config/mqtt',
        name: 'config-mqtt',
        component: () => import('@/views/MqttConfigView.vue'),
        meta: { title: 'MQTT' },
      },
      {
        path: 'debug/module',
        name: 'debug-module',
        component: () => import('@/views/DebugView.vue'),
        meta: { title: '机械臂调试', compact: true },
      },
      {
        path: 'debug/errors',
        name: 'debug-errors',
        component: () => import('@/views/ErrorCodeView.vue'),
        meta: { title: '错误码' },
      },
      {
        /* 点动调试已并入调试台页签，旧地址自动跳转 */
        path: 'debug/jog',
        name: 'debug-jog',
        redirect: '/debug/module',
      },
      {
        path: 'module-params',
        name: 'module-params',
        component: FeaturePending,
        meta: { title: '模块参数' },
      },
      {
        path: 'system',
        name: 'system',
        component: () => import('@/views/SystemView.vue'),
        meta: { title: '系统维护' },
      },
      {
        path: 'system/firmware',
        name: 'system-firmware',
        component: () => import('@/views/FirmwareUpgradeView.vue'),
        meta: { title: '固件升级' },
      },

      /* 不在新版侧栏展示、但保留直达入口的页面 */
      {
        path: 'monitor',
        name: 'monitor',
        component: () => import('@/views/MonitorView.vue'),
        meta: { title: '视频监控' },
      },
      {
        path: 'design',
        name: 'design',
        component: FeaturePending,
        meta: { title: '设计规范' },
      },

      /* 兼容旧地址 */
      { path: 'control', redirect: { name: 'debug-module' } },
      { path: 'debug/func', redirect: { name: 'debug-module' } },
      { path: 'config', redirect: { name: 'config-plc' } },
      { path: 'debug', redirect: { name: 'debug-module' } },
    ],
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'notFound',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { title: '页面不存在', public: true },
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

router.afterEach((to) => {
  const title = typeof to.meta.title === 'string' ? to.meta.title : ''
  document.title = title ? `${title} · 机巢中枢控制台` : '机巢中枢控制台'
})

router.beforeEach((to) => {
  const userStore = useUserStore()
  if (!userStore.isLoggedIn && to.name !== 'login') {
    return { name: 'login' }
  }
  return true
})

export default router
