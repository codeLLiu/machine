import { onScopeDispose, ref } from 'vue'
import type { AxisPositionItem, InitialPositionItem } from '@/api/types'

/* ============================================================
   轴定义 / 位姿常量
   ============================================================ */

export interface ArmAxisMeta {
  num: number
  name: string
  short: string
  neg: string
  pos: string
  min: number
  max: number
}

export const ARM_AXIS_META: ArmAxisMeta[] = [
  { num: 0, name: '机械臂 X 轴', short: 'X', neg: '左移', pos: '右移', min: -600, max: 600 },
  { num: 1, name: '机械臂 Y 轴', short: 'Y', neg: '后移', pos: '前移', min: -400, max: 400 },
  { num: 2, name: '机械臂 Z 轴', short: 'Z', neg: '下移', pos: '上移', min: 0, max: 300 },
  { num: 3, name: '升降平台', short: 'L', neg: '下降', pos: '上升', min: 0, max: 400 },
  { num: 4, name: '归中 X 轴', short: 'CX', neg: '向外', pos: '向内', min: 0, max: 100 },
  { num: 5, name: '归中 Y 轴', short: 'CY', neg: '向外', pos: '向内', min: 0, max: 100 },
  { num: 6, name: '收桨 X 轴', short: 'PX', neg: '向外', pos: '向内', min: 0, max: 100 },
  { num: 7, name: '收桨 Y 轴', short: 'PY', neg: '向外', pos: '向内', min: 0, max: 100 },
]

/** 仿真位姿，与 ArmScene 的 1:100 映射保持一致（实机以 /api 返回坐标为准） */
export const ARM_POSES = {
  home: { x: -560, y: -350, z: 300 },
  zero: { x: 0, y: 0, z: 300 },
  slots: [
    { x: -478, y: 200 },
    { x: -353, y: 200 },
    { x: -228, y: 200 },
  ],
  slotZ: 10,
  uav: { x: 250, y: 0 },
  uavButtonZ: 235,
  liftUp: 400,
}

/** 判断“机械臂在某点上方”的容差（mm） */
export const ARM_TOL = 25
/** 夹爪半开口（mm） */
export const ARM_JAW = { open: 55, empty: 8, battery: 40 }

const ARM_SPEED = [500, 500, 300, 200, 60, 60, 60, 60, 150]

/** 初始坐标默认清单：实机以 /api/getInitialPosition 返回为准 */
export const DEFAULT_INITIAL_POSITIONS: InitialPositionItem[] = [
  { id: '400', name: '电池仓1号位机械臂X轴', realPosition: '-478', defaultPosition: '-478' },
  { id: '401', name: '电池仓1号位机械臂Y轴', realPosition: '200', defaultPosition: '200' },
  { id: '402', name: '电池仓2号位机械臂X轴', realPosition: '-353', defaultPosition: '-353' },
  { id: '403', name: '电池仓2号位机械臂Y轴', realPosition: '200', defaultPosition: '200' },
  { id: '404', name: '电池仓3号位机械臂X轴', realPosition: '-228', defaultPosition: '-228' },
  { id: '405', name: '电池仓3号位机械臂Y轴', realPosition: '200', defaultPosition: '200' },
  { id: '406', name: '电池仓取放位机械臂Z轴', realPosition: '10', defaultPosition: '10' },
  { id: '410', name: 'M400上方机械臂X轴', realPosition: '250', defaultPosition: '250' },
  { id: '411', name: 'M400上方机械臂Y轴', realPosition: '0', defaultPosition: '0' },
  { id: '412', name: 'M400电池取放位机械臂Z轴', realPosition: '160', defaultPosition: '160' },
  { id: '413', name: 'M400电池按键位机械臂Z轴', realPosition: '235', defaultPosition: '235' },
  { id: '420', name: '工作区原点机械臂X轴', realPosition: '0', defaultPosition: '0' },
  { id: '421', name: '工作区原点机械臂Y轴', realPosition: '0', defaultPosition: '0' },
  { id: '422', name: '工作区原点机械臂Z轴', realPosition: '300', defaultPosition: '300' },
  { id: '430', name: 'Home点机械臂X轴', realPosition: '-560', defaultPosition: '-560' },
  { id: '431', name: 'Home点机械臂Y轴', realPosition: '-350', defaultPosition: '-350' },
  { id: '432', name: 'Home点机械臂Z轴', realPosition: '300', defaultPosition: '300' },
  { id: '440', name: '升降平台上升位', realPosition: '400', defaultPosition: '400' },
  { id: '441', name: '升降平台下降位', realPosition: '0', defaultPosition: '0' },
  { id: '442', name: '归中X轴闭合位', realPosition: '100', defaultPosition: '100' },
  { id: '443', name: '归中Y轴闭合位', realPosition: '100', defaultPosition: '100' },
  { id: '444', name: '收桨X轴闭合位', realPosition: '100', defaultPosition: '100' },
  { id: '445', name: '收桨Y轴闭合位', realPosition: '100', defaultPosition: '100' },
]

/* ============================================================
   单步命令目录（文案沿用设计稿，cmd 与接口文档一致）
   ============================================================ */

export interface ArmCommand {
  cmd: string
  label: string
  icon: string
  tip: string
}

export interface ArmCommandGroup {
  key: string
  title: string
  desc: string
  items: ArmCommand[]
}

export const ARM_COMMAND_GROUPS: ArmCommandGroup[] = [
  {
    key: 'arm',
    title: '机械臂定位',
    desc: '整段位姿动作',
    items: [
      { cmd: 'armToHome', label: '回 Home 点', icon: 'H', tip: '如果不在原点，先回到工作区原点。' },
      { cmd: 'armHomeToZero', label: 'Home → 工作原点', icon: '0', tip: '机械臂要在 Home 点。' },
      { cmd: 'armWorkToZero', label: '工作区 → 原点', icon: '↩', tip: '机械臂要在工作区。' },
      { cmd: 'armToBattery1', label: '去电池仓 1', icon: 'B1', tip: '如果不在原点，先回到工作区原点。' },
      { cmd: 'armToBattery2', label: '去电池仓 2', icon: 'B2', tip: '如果不在原点，先回到工作区原点。' },
      { cmd: 'armToBattery3', label: '去电池仓 3', icon: 'B3', tip: '如果不在原点，先回到工作区原点。' },
      { cmd: 'armToUav', label: '去 M400 上方', icon: 'U', tip: '如果不在原点，先回到工作区原点。' },
    ],
  },
  {
    key: 'jaw',
    title: '夹爪 / 电池',
    desc: '下探、抓取、释放',
    items: [
      { cmd: 'jawGrabFromBattSlot', label: '抓起电池仓电池', icon: 'G↓', tip: '机械臂已经移动到电池仓上方。' },
      { cmd: 'jawReleaseToBattSlot', label: '放回电池仓', icon: 'P↓', tip: '机械臂已经移动到电池仓上方。' },
      { cmd: 'jawGrabFromUav', label: '抓起 M400 电池', icon: 'G↑', tip: '机械臂已经移动到无人机上方。' },
      { cmd: 'jawReleaseToUav', label: '放下 M400 电池', icon: 'P↑', tip: '机械臂已经移动到无人机上方。' },
      { cmd: 'jawUavPower', label: 'M400 开关机', icon: '⏻', tip: '短按接长按 3 秒；机械臂在无人机上方。' },
      { cmd: 'jawUavMatch', label: 'M400 对频', icon: 'RF', tip: '按键长按 5 秒。' },
    ],
  },
  {
    key: 'nest',
    title: '机巢机构',
    desc: '升降、归中、收桨、夹爪',
    items: [
      { cmd: 'liftUp', label: '停机坪升起', icon: '↑', tip: '升降平台上升至作业高度。' },
      { cmd: 'center', label: '执行一次归中', icon: '◎', tip: '停机坪要停在上方。' },
      { cmd: 'Propeller', label: 'M400 收桨', icon: '✦', tip: '执行归中结束才能执行。' },
      { cmd: 'jawRelease', label: '释放夹爪', icon: '◁▶', tip: '空夹爪释放；携物时请使用对应的放下命令。' },
      { cmd: 'jawFixed', label: '闭合夹爪', icon: '▶◁', tip: '夹爪状态直接切换。' },
    ],
  },
]

export const ARM_COMMANDS: ArmCommand[] = ARM_COMMAND_GROUPS.flatMap((group) => group.items)

/* ============================================================
   初始坐标 → 3D 标记点
   ============================================================ */

export interface ArmMarker {
  name: string
  x: number
  y: number
  z?: number
  active?: boolean
}

export function parseCoordName(name: string): { group: string; axis: 'x' | 'y' | 'z' } | null {
  const matched = name.match(/^(.+?)机械臂\s*([XYZ])\s*轴/)
  if (!matched) return null
  return { group: matched[1].trim(), axis: matched[2].toLowerCase() as 'x' | 'y' | 'z' }
}

export function buildMarkers(coords: InitialPositionItem[], activeGroup: string): ArmMarker[] {
  const groups = new Map<string, { x?: number; y?: number; z?: number }>()

  for (const coord of coords) {
    const parsed = parseCoordName(coord.name)
    if (!parsed) continue
    const value = Number(coord.realPosition)
    if (!Number.isFinite(value)) continue
    const entry = groups.get(parsed.group) ?? {}
    entry[parsed.axis] = value
    groups.set(parsed.group, entry)
  }

  const markers: ArmMarker[] = []
  for (const [name, pose] of groups) {
    if (pose.x === undefined || pose.y === undefined) continue
    markers.push({ name, x: pose.x, y: pose.y, z: pose.z, active: name === activeGroup })
  }
  return markers
}

/* ============================================================
   仿真 / 渲染状态引擎
   ============================================================ */

interface Motion {
  entries: Array<[number, number]>
  from: number[]
  el: number
  dur: number
  resolve: () => void
  reject: (error: Error) => void
}

function clampAxis(num: number, value: number): number {
  const meta = ARM_AXIS_META[num]
  if (!meta) return value
  return Math.min(meta.max, Math.max(meta.min, value))
}

export function useArmRobot() {
  /** 0~7 为接口轴，8 为夹爪半开口（mm） */
  const axes = ref<number[]>([-120, -100, 300, 20, 0, 0, 0, 0, ARM_JAW.empty])
  const slots = ref<boolean[]>([true, true, true])
  const uavBattery = ref(true)
  const carrying = ref<'slot' | 'uav' | null>(null)
  const uavOn = ref(false)
  const centered = ref(false)
  const folded = ref(false)
  const matching = ref(false)
  const pressing = ref(false)
  const coords = ref<InitialPositionItem[]>(DEFAULT_INITIAL_POSITIONS.map((item) => ({ ...item })))
  const timeScale = ref(1.5)
  const jogScale = ref(0.5)

  let motion: Motion | null = null
  const jogs: Record<number, number> = {}

  function move(target: Record<number, number>, minDuration = 0): Promise<void> {
    return new Promise((resolve, reject) => {
      const entries = Object.entries(target)
        .map(([key, value]) => [Number(key), clampAxis(Number(key), value)] as [number, number])
        .filter(([index]) => index >= 0 && index <= 8)
      const from = axes.value.slice()
      let duration = minDuration
      for (const [index, value] of entries) {
        duration = Math.max(duration, Math.abs(value - from[index]) / ARM_SPEED[index])
      }
      motion = { entries, from, el: 0, dur: Math.max(duration, 0.05), resolve, reject }
    })
  }

  function wait(seconds: number): Promise<void> {
    return move({}, seconds)
  }

  function advance(dt: number): void {
    const running = motion
    if (running) {
      running.el += dt * timeScale.value
      const k = Math.min(1, running.el / running.dur)
      const eased = k * k * (3 - 2 * k)
      for (const [index, value] of running.entries) {
        axes.value[index] = running.from[index] + (value - running.from[index]) * eased
      }
      if (k >= 1) {
        motion = null
        running.resolve()
      }
      return
    }

    for (const key in jogs) {
      const num = Number(key)
      const direction = jogs[key]
      axes.value[num] = clampAxis(num, axes.value[num] + direction * ARM_SPEED[num] * jogScale.value * dt)
    }
  }

  let frameId = 0
  let lastFrame = 0
  function frame(now: number): void {
    const dt = Math.min(0.05, (now - lastFrame) / 1000)
    lastFrame = now
    advance(dt)
    frameId = requestAnimationFrame(frame)
  }
  lastFrame = performance.now()
  frameId = requestAnimationFrame(frame)
  onScopeDispose(() => cancelAnimationFrame(frameId))

  function jogStart(num: number, direction: number): void {
    jogs[num] = direction
  }

  function jogStop(num: number): void {
    delete jogs[num]
  }

  function jogStopAll(): void {
    for (const key in jogs) delete jogs[key]
  }

  function abort(): void {
    if (motion) {
      const running = motion
      motion = null
      running.reject(new Error('已停止'))
    }
    jogStopAll()
  }

  function applyAxisPositions(list: AxisPositionItem[]): void {
    for (const item of list) {
      if (item.num < 0 || item.num > 7) continue
      const value = Number(item.position)
      if (!Number.isFinite(value)) continue
      axes.value[item.num] = clampAxis(item.num, value)
    }
  }

  function setCoords(list: InitialPositionItem[]): void {
    if (!list.length) return
    coords.value = list.map((item) => ({ ...item }))
  }

  function setCoordValue(id: string, value: string): void {
    const target = coords.value.find((item) => item.id === id)
    if (target) target.realPosition = value
  }

  function resetCoords(): void {
    coords.value = DEFAULT_INITIAL_POSITIONS.map((item) => ({ ...item }))
  }

  /* ---------- 位姿（初始坐标优先，缺失时回退到默认位姿） ---------- */

  function coordValue(id: string): number | null {
    const found = coords.value.find((item) => item.id === id)
    if (!found) return null
    const value = Number(found.realPosition)
    return Number.isFinite(value) ? value : null
  }

  function homePose(): { x: number; y: number; z: number } {
    return {
      x: coordValue('430') ?? ARM_POSES.home.x,
      y: coordValue('431') ?? ARM_POSES.home.y,
      z: coordValue('432') ?? ARM_POSES.home.z,
    }
  }

  function zeroPose(): { x: number; y: number; z: number } {
    return {
      x: coordValue('420') ?? ARM_POSES.zero.x,
      y: coordValue('421') ?? ARM_POSES.zero.y,
      z: coordValue('422') ?? ARM_POSES.zero.z,
    }
  }

  function slotPose(index: number): { x: number; y: number } {
    const base = 400 + index * 2
    return {
      x: coordValue(String(base)) ?? ARM_POSES.slots[index].x,
      y: coordValue(String(base + 1)) ?? ARM_POSES.slots[index].y,
    }
  }

  function uavPose(): { x: number; y: number } {
    return {
      x: coordValue('410') ?? ARM_POSES.uav.x,
      y: coordValue('411') ?? ARM_POSES.uav.y,
    }
  }

  function slotPickZ(): number {
    return clampAxis(2, coordValue('406') ?? ARM_POSES.slotZ)
  }

  function uavButtonZ(): number {
    return clampAxis(2, coordValue('413') ?? ARM_POSES.uavButtonZ)
  }

  /* ---------- 位姿判断 ---------- */

  function near(x: number, y: number): boolean {
    return Math.hypot(axes.value[0] - x, axes.value[1] - y) < ARM_TOL
  }

  function slotIndex(): number {
    return ARM_POSES.slots.findIndex((_pose, index) => {
      const target = slotPose(index)
      return near(target.x, target.y)
    })
  }

  function overUav(): boolean {
    const pose = uavPose()
    return near(pose.x, pose.y)
  }

  function atHome(): boolean {
    const pose = homePose()
    return near(pose.x, pose.y)
  }

  function liftRaised(): boolean {
    return axes.value[3] >= 390
  }

  function uavPickZ(): number {
    const platformY = -2 + axes.value[3] * 0.0075
    const batteryY = platformY + 1.15
    return clampAxis(2, (batteryY - 0.77) / 0.01)
  }

  function uavApproachZ(): number {
    return clampAxis(2, Math.max(240, uavPickZ() + 100))
  }

  /* ---------- 动作序列 ---------- */

  async function raise(): Promise<void> {
    await move({ 2: zeroPose().z })
  }

  async function goXY(x: number, y: number): Promise<void> {
    await move({ 0: x, 1: y })
  }

  async function toXY(x: number, y: number): Promise<void> {
    if (atHome()) {
      const zero = zeroPose()
      await raise()
      await goXY(zero.x, zero.y)
    }
    await raise()
    await goXY(x, y)
  }

  async function press(seconds: number): Promise<void> {
    pressing.value = true
    try {
      await wait(seconds)
    } finally {
      pressing.value = false
    }
  }

  async function armToHome(): Promise<void> {
    const home = homePose()
    await raise()
    await goXY(home.x, home.y)
    await move({ 2: home.z })
  }

  async function armToZero(): Promise<void> {
    const zero = zeroPose()
    await raise()
    await goXY(zero.x, zero.y)
  }

  async function armToBattery(index: number): Promise<void> {
    const pose = slotPose(index)
    await toXY(pose.x, pose.y)
  }

  async function armToUav(): Promise<void> {
    const pose = uavPose()
    await toXY(pose.x, pose.y)
    await move({ 2: uavApproachZ() })
  }

  async function jawGrabFromBattSlot(): Promise<void> {
    const index = slotIndex()
    await move({ 8: ARM_JAW.open })
    await move({ 2: slotPickZ() })
    if (index >= 0 && slots.value[index]) {
      slots.value[index] = false
      carrying.value = 'slot'
    }
    await move({ 8: ARM_JAW.battery })
    await raise()
  }

  async function jawReleaseToBattSlot(): Promise<void> {
    const index = slotIndex()
    await move({ 2: slotPickZ() })
    if (carrying.value && index >= 0 && !slots.value[index]) {
      slots.value[index] = true
      carrying.value = null
    }
    await move({ 8: ARM_JAW.open })
    await raise()
  }

  async function jawGrabFromUav(): Promise<void> {
    await move({ 8: ARM_JAW.open })
    await move({ 2: uavPickZ() })
    if (overUav() && uavBattery.value) {
      uavBattery.value = false
      carrying.value = 'uav'
    }
    await move({ 8: ARM_JAW.battery })
    await raise()
  }

  async function jawReleaseToUav(): Promise<void> {
    await move({ 2: uavPickZ() })
    if (carrying.value && overUav() && !uavBattery.value) {
      uavBattery.value = true
      carrying.value = null
    }
    await move({ 8: ARM_JAW.open })
    await raise()
  }

  async function jawUavPower(): Promise<void> {
    const buttonZ = uavButtonZ()
    const hover = Math.max(uavPickZ() + 55, buttonZ + 20)
    await move({ 8: ARM_JAW.empty })
    await move({ 2: hover })
    await move({ 2: buttonZ })
    await press(0.4)
    await move({ 2: hover })
    await wait(0.25)
    await move({ 2: buttonZ })
    await press(1.6)
    uavOn.value = !uavOn.value
    await raise()
  }

  async function jawUavMatch(): Promise<void> {
    if (!overUav()) {
      const pose = uavPose()
      await toXY(pose.x, pose.y)
    }
    await move({ 8: ARM_JAW.empty })
    await move({ 2: uavButtonZ() })
    matching.value = true
    try {
      await press(2.6)
    } finally {
      matching.value = false
    }
    await raise()
  }

  async function liftUp(): Promise<void> {
    await move({ 3: clampAxis(3, coordValue('440') ?? ARM_POSES.liftUp) })
  }

  async function center(): Promise<void> {
    await move({ 4: 80, 5: 80 })
    await wait(0.35)
    await move({ 4: 0, 5: 0 })
    centered.value = true
  }

  async function propeller(): Promise<void> {
    await move({ 6: 80, 7: 80 })
    folded.value = true
    await wait(0.35)
    await move({ 6: 0, 7: 0 })
  }

  async function jawRelease(): Promise<void> {
    await move({ 8: ARM_JAW.open })
  }

  async function jawFixed(): Promise<void> {
    await move({ 8: carrying.value ? ARM_JAW.battery : ARM_JAW.empty })
  }

  const RUNNERS: Record<string, () => Promise<void>> = {
    armToHome,
    armHomeToZero: armToZero,
    armWorkToZero: armToZero,
    armToBattery1: () => armToBattery(0),
    armToBattery2: () => armToBattery(1),
    armToBattery3: () => armToBattery(2),
    armToUav,
    jawGrabFromBattSlot,
    jawReleaseToBattSlot,
    jawGrabFromUav,
    jawReleaseToUav,
    jawUavPower,
    jawUavMatch,
    liftUp,
    center,
    Propeller: propeller,
    jawRelease,
    jawFixed,
  }

  /* ---------- 前提条件 ---------- */

  function preconditionError(cmd: string): string | null {
    switch (cmd) {
      case 'armHomeToZero':
        return atHome() ? null : '机械臂不在 Home 点'
      case 'armWorkToZero':
        return atHome() ? '机械臂在 Home 点，请先执行 Home → 工作区原点' : null
      case 'jawGrabFromBattSlot': {
        if (carrying.value) return '夹爪已夹持电池'
        const index = slotIndex()
        if (index < 0) return '机械臂不在电池仓上方（或坐标未对准）'
        return slots.value[index] ? null : `电池仓 ${index + 1} 号位没有电池`
      }
      case 'jawReleaseToBattSlot': {
        if (!carrying.value) return '夹爪上没有电池'
        const index = slotIndex()
        if (index < 0) return '机械臂不在电池仓上方（或坐标未对准）'
        return slots.value[index] ? `电池仓 ${index + 1} 号位已有电池` : null
      }
      case 'jawGrabFromUav':
        if (carrying.value) return '夹爪已夹持电池'
        if (!overUav()) return '机械臂不在 M400 上方'
        if (!liftRaised()) return '停机坪还没升起'
        return uavBattery.value ? null : 'M400 上没有电池'
      case 'jawReleaseToUav':
        if (!carrying.value) return '夹爪上没有电池'
        if (!overUav()) return '机械臂不在 M400 上方'
        if (!liftRaised()) return '停机坪还没升起'
        return uavBattery.value ? 'M400 上已有电池' : null
      case 'jawUavPower':
        if (carrying.value) return '夹爪上有电池，无法按键'
        return overUav() ? null : '机械臂不在 M400 上方'
      case 'jawUavMatch':
        if (carrying.value) return '夹爪上有电池，无法对频'
        return overUav() ? null : '机械臂不在 M400 上方'
      case 'center':
        return liftRaised() ? null : '停机坪还没升起'
      case 'Propeller':
        if (!liftRaised()) return '停机坪还没升起'
        return centered.value ? null : '需先执行「执行一次归中」'
      case 'jawRelease':
        return carrying.value ? '夹爪上仍有电池，先放到仓位' : null
      default:
        return null
    }
  }

  async function runCommand(cmd: string): Promise<void> {
    const reason = preconditionError(cmd)
    if (reason) throw new Error(reason)
    const runner = RUNNERS[cmd]
    if (!runner) throw new Error(`未实现的单步命令：${cmd}`)
    await runner()
  }

  function reset(): void {
    abort()
    axes.value = [-120, -100, 300, 20, 0, 0, 0, 0, ARM_JAW.empty]
    slots.value = [true, true, true]
    uavBattery.value = true
    carrying.value = null
    uavOn.value = false
    centered.value = false
    folded.value = false
    matching.value = false
    pressing.value = false
    resetCoords()
  }

  return {
    axes,
    slots,
    uavBattery,
    carrying,
    uavOn,
    centered,
    folded,
    matching,
    pressing,
    coords,
    timeScale,
    jogScale,
    move,
    wait,
    jogStart,
    jogStop,
    jogStopAll,
    abort,
    applyAxisPositions,
    setCoords,
    setCoordValue,
    resetCoords,
    preconditionError,
    runCommand,
    reset,
  }
}
