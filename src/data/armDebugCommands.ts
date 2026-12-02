/**
 * 机械臂调试台的指令清单，来源 docs/UI设计稿/机械臂终版.html。
 * 单步 / 功能调试共用一套结构：分组 → 指令（命令字 + 中文名 + 前提 + 已验证标记）。
 */

export interface ArmDebugCommand {
  /** 下发给 /api/stepDebug 或 /api/functionDebug 的 cmd */
  cmd: string
  /** 中文名 */
  label: string
  /** 前提条件 / 说明 */
  note?: string
  /** Apifox 标注已验证 */
  verified?: boolean
}

export interface ArmDebugGroup {
  key: string
  title: string
  items: ArmDebugCommand[]
}

export interface ArmDebugSequence {
  key: string
  title: string
  cmds: string[]
}

/** 需要二次确认的高风险动作 */
export const ARM_DANGER_COMMANDS = new Set(['power', 'replace', 'uavPower'])

/** 单步调试（POST /api/stepDebug） */
export const ARM_STEP_GROUPS: ArmDebugGroup[] = [
  {
    key: 'dock',
    title: '停机坪',
    items: [
      { cmd: 'requestLand', label: '停机坪升起', note: '无飞机' },
      { cmd: 'takeoffClosing', label: '停机坪下降', note: '无飞机' },
      { cmd: 'requestTakeoff', label: '升起并松开起落架', note: '有飞机' },
      { cmd: 'requestLandClose', label: '归中并下降', note: '有飞机' },
      { cmd: 'liftUp', label: '停机坪升起状态', note: '—' },
    ],
  },
  {
    key: 'move',
    title: '机械臂移动',
    items: [
      { cmd: 'armToHome', label: '移至 Home 点', note: '不在原点则先回工作原点' },
      { cmd: 'armHomeToZero', label: 'Home → 工作区原点', note: '机械臂须在 Home 点' },
      { cmd: 'armWorkToZero', label: '工作区 → 工作区原点', note: '机械臂须在工作区' },
      { cmd: 'armToBattery1', label: '移至电池仓 1 号位', note: '不在原点则先回工作原点' },
      { cmd: 'armToBattery2', label: '移至电池仓 2 号位', note: '不在原点则先回工作原点' },
      { cmd: 'armToBattery3', label: '移至电池仓 3 号位', note: '不在原点则先回工作原点' },
      { cmd: 'armToUav', label: '移至 M400 上方', note: '不在原点则先回工作原点' },
    ],
  },
  {
    key: 'jaw',
    title: '夹爪取放',
    items: [
      { cmd: 'jawGrabFromBattSlot', label: '抓取电池仓电池', note: '机械臂已在电池仓上方' },
      { cmd: 'jawReleaseToBattSlot', label: '放下电池到电池仓', note: '机械臂已在电池仓上方' },
      { cmd: 'jawGrabFromUav', label: '抓取 M400 电池', note: '机械臂已在无人机上方' },
      { cmd: 'jawReleaseToUav', label: '放下电池到 M400', note: '机械臂已在无人机上方' },
      { cmd: 'jawUavPower', label: 'M400 电池按键开关机', note: '已在无人机上方；短按接长按 3 秒' },
      { cmd: 'jawUavMatch', label: 'M400 长按 5 秒对频', note: '不在原点则先回工作原点' },
      { cmd: 'jawRelease', label: '释放夹爪', note: '—' },
      { cmd: 'jawFixed', label: '紧闭夹爪', note: '—' },
    ],
  },
  {
    key: 'center',
    title: '归中 / 收桨',
    items: [
      { cmd: 'center', label: '进行一次归中', note: '停机坪须已升起' },
      { cmd: 'Propeller', label: 'M400 进行一次收桨', note: '须先完成归中' },
    ],
  },
]

/** 功能调试（POST /api/functionDebug） */
export const ARM_FUNC_GROUPS: ArmDebugGroup[] = [
  {
    key: 'flow',
    title: '流程类',
    items: [
      { cmd: 'requestLand', label: '停机坪升起', note: '无飞机', verified: true },
      { cmd: 'takeoffClosing', label: '停机坪下降', note: '无飞机', verified: true },
      { cmd: 'requestTakeoff', label: '升起并松开起落架', note: '有飞机', verified: true },
      { cmd: 'requestLandClose', label: '归中并下降', note: '有飞机', verified: true },
    ],
  },
  {
    key: 'single',
    title: '单独操作',
    items: [
      { cmd: 'errRest', label: '复位伺服错误代码', verified: true },
      { cmd: 'replace', label: '换电池', verified: true },
      { cmd: 'undercartRelease', label: '起落架释放', verified: true },
      { cmd: 'undercartFixed', label: '起落架固定', verified: true },
      { cmd: 'power', label: '开关机一次', verified: true },
      { cmd: 'fingerOpen', label: '指尖打开', verified: true },
      { cmd: 'fingerClose', label: '指尖闭合', verified: true },
      { cmd: 'matchStart', label: '开始对频状态', verified: true },
      { cmd: 'rcOpen', label: '打开遥控器', verified: true },
      { cmd: 'rcClose', label: '关闭遥控器' },
      { cmd: 'lightOff', label: '关闭灯光' },
      { cmd: 'uavPower', label: '无人机开/关机' },
      { cmd: 'liveOn', label: '开始推流' },
      { cmd: 'liveOff', label: '结束推流', note: '文档中同时标为「开启灯光」，以实机为准' },
      { cmd: 'clear', label: '清除错误' },
      { cmd: 'acOpen', label: '打开压缩机' },
      { cmd: 'acClose', label: '关闭压缩机' },
    ],
  },
]

/** 常用组合流程 */
export const ARM_SEQUENCES: ArmDebugSequence[] = [
  {
    key: 'unload',
    title: '卸下机上电池 → 放入空仓 1',
    cmds: ['armToUav', 'jawGrabFromUav', 'armToBattery1', 'jawReleaseToBattSlot', 'armWorkToZero'],
  },
  {
    key: 'load',
    title: '取仓 2 电池 → 装入 M400',
    cmds: ['armToBattery2', 'jawGrabFromBattSlot', 'armToUav', 'jawReleaseToUav', 'armWorkToZero'],
  },
]
