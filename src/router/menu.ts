/**
 * 侧栏菜单配置。
 * 单独成模块，避免 router → AdminLayout → Sidebar/Header → router 的循环依赖
 * （循环依赖会导致直接刷新非登录页时出现 “Cannot access 'AdminLayout' before initialization”）。
 */

export interface MenuItem {
  name: string
  title: string
  icon: string
}

export interface MenuGroup {
  label: string
  items: MenuItem[]
}

/** 侧栏菜单：分组与图标对照 UI 优化方案设计稿 */
export const appMenu: MenuGroup[] = [
  {
    label: '总览',
    items: [{ name: 'overview', title: '机巢状态', icon: 'navStatus' }],
  },
  {
    label: '配置',
    items: [
      { name: 'config-camera', title: '摄像头', icon: 'navCamera' },
      { name: 'config-plc', title: 'PLC', icon: 'navPlc' },
      { name: 'config-mqtt', title: 'MQTT', icon: 'navMqtt' },
    ],
  },
  {
    label: '调试',
    items: [
      /* 单步 / 点动 / 坐标已合并为同一个调试台，侧栏只保留一个入口 */
      { name: 'debug-module', title: '机械臂调试', icon: 'navModuleDebug' },
      { name: 'debug-errors', title: '错误码', icon: 'alert' },
      { name: 'module-params', title: '模块参数', icon: 'navParams' },
    ],
  },
  {
    label: '系统服务',
    items: [
      { name: 'system', title: '系统维护', icon: 'navSystem' },
      { name: 'system-firmware', title: '固件升级', icon: 'upload' },
    ],
  },
]

export interface MenuTrail {
  title: string
  group: string
}

/** 顶栏面包屑：按当前路由名找到所属分组与菜单标题 */
export function findMenuTrail(name: string | symbol | null | undefined): MenuTrail {
  if (typeof name !== 'string') return { title: '', group: '' }
  for (const group of appMenu) {
    const item = group.items.find((entry) => entry.name === name)
    if (item) return { title: item.title, group: group.label }
  }
  return { title: '', group: '' }
}
