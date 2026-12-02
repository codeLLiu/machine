import { onScopeDispose, ref } from 'vue'
import type { AxisPositionItem, InitialPositionItem } from '@/api/types'

/* ============================================================
   轴定义 / 位姿常量（与 docs/UI设计稿/机械臂4.html 保持一致）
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
  { num: 0, name: '机械臂 X 轴', short: 'X', neg: '左移', pos: '右移', min: -500, max: 500 },
  { num: 1, name: '机械臂 Y 轴', short: 'Y', neg: '后移', pos: '前移', min: -500, max: 500 },
  { num: 2, name: '机械臂 Z 轴', short: 'Z', neg: '下移', pos: '上移', min: 0, max: 600 },
  { num: 3, name: '升降平台', short: 'L', neg: '下降', pos: '上升', min: 0, max: 260 },
  { num: 4, name: '归中 X 轴', short: 'CX', neg: '向外', pos: '向内', min: -100, max: 100 },
  { num: 5, name: '归中 Y 轴', short: 'CY', neg: '向外', pos: '向内', min: -100, max: 100 },
  { num: 6, name: '收桨 X 轴', short: 'PX', neg: '向外', pos: '向内', min: -80, max: 80 },
  { num: 7, name: '收桨 Y 轴', short: 'PY', neg: '向外', pos: '向内', min: -80, max: 80 },
]

/** 3D 场景使用同一套映射：X/Y ±500 → ±2.25 / ±1.75，Z 0~600 → 0.25~2.40 */
export const ARM_POSES = {
  home: { x: -420, y: -380, z: 520 },
  zero: { x: 0, y: 0, z: 320 },
  battery: [
    { x: -440, y: 320, z: 390 },
    { x: -200, y: 320, z: 390 },
    { x: 40, y: 320, z: 390 },
  ],
  uav: { x: 380, y: -250 },
}

export const BATTERY_PICK_Z = 55
/** 停机坪升起位 */
export const ARM_LIFT_UP = 240
/** 判断「机械臂在某点上方」的容差（mm） */
export const ARM_NEAR_POSE = 160
/** 电池仓对位容差（mm） */
export const ARM_SLOT_TOL = 180

const JOG_SPEED = [120, 120, 85, 55, 52, 52, 46, 46]

/** 初始坐标默认清单：实机以 /api/getInitialPosition 返回为准 */
export const DEFAULT_INITIAL_POSITIONS: InitialPositionItem[] = [
  { id: '401', name: '工作区原点机械臂 X 轴', realPosition: '0', defaultPosition: '0' },
  { id: '402', name: '工作区原点机械臂 Y 轴', realPosition: '0', defaultPosition: '0' },
  { id: '403', name: '工作区原点机械臂 Z 轴', realPosition: '320', defaultPosition: '320' },
  { id: '410', name: 'Home 点机械臂 X 轴', realPosition: '-420', defaultPosition: '-420' },
  { id: '411', name: 'Home 点机械臂 Y 轴', realPosition: '-380', defaultPosition: '-380' },
  { id: '412', name: 'Home 点机械臂 Z 轴', realPosition: '520', defaultPosition: '520' },
  {
    id: '420',
    name: '电池仓 1 号位机械臂 X 轴',
    realPosition: String(ARM_POSES.battery[0].x),
    defaultPosition: String(ARM_POSES.battery[0].x),
  },
  {
    id: '421',
    name: '电池仓 1 号位机械臂 Y 轴',
    realPosition: String(ARM_POSES.battery[0].y),
    defaultPosition: String(ARM_POSES.battery[0].y),
  },
  {
    id: '422',
    name: '电池仓 1 号位机械臂 Z 轴',
    realPosition: String(ARM_POSES.battery[0].z),
    defaultPosition: String(ARM_POSES.battery[0].z),
  },
  {
    id: '430',
    name: '电池仓 2 号位机械臂 X 轴',
    realPosition: String(ARM_POSES.battery[1].x),
    defaultPosition: String(ARM_POSES.battery[1].x),
  },
  {
    id: '431',
    name: '电池仓 2 号位机械臂 Y 轴',
    realPosition: String(ARM_POSES.battery[1].y),
    defaultPosition: String(ARM_POSES.battery[1].y),
  },
  {
    id: '440',
    name: '电池仓 3 号位机械臂 X 轴',
    realPosition: String(ARM_POSES.battery[2].x),
    defaultPosition: String(ARM_POSES.battery[2].x),
  },
  {
    id: '450',
    name: 'M400 上方机械臂 X 轴',
    realPosition: String(ARM_POSES.uav.x),
    defaultPosition: String(ARM_POSES.uav.x),
  },
  {
    id: '451',
    name: 'M400 上方机械臂 Y 轴',
    realPosition: String(ARM_POSES.uav.y),
    defaultPosition: String(ARM_POSES.uav.y),
  },
  { id: '460', name: '升降平台', realPosition: '20', defaultPosition: '20' },
  { id: '470', name: '归中 X 轴', realPosition: '0', defaultPosition: '0' },
  { id: '471', name: '归中 Y 轴', realPosition: '0', defaultPosition: '0' },
  { id: '480', name: '收桨 X 轴', realPosition: '0', defaultPosition: '0' },
  { id: '481', name: '收桨 Y 轴', realPosition: '0', defaultPosition: '0' },
]

/* ============================================================
   单步命令目录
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
      { cmd: 'armToHome', label: '回 Home 点', icon: 'H', tip: '如果不在原点，先回到工作原点。' },
      { cmd: 'armHomeToZero', label: 'Home → 工作原点', icon: '0', tip: '机械臂要在 Home 点。' },
      { cmd: 'armWorkToZero', label: '工作区 → 原点', icon: '↩', tip: '机械臂要在工作区。' },
      { cmd: 'armToBattery1', label: '去电池仓 1', icon: 'B1', tip: '如果不在原点，先回到工作原点。' },
      { cmd: 'armToBattery2', label: '去电池仓 2', icon: 'B2', tip: '如果不在原点，先回到工作原点。' },
      { cmd: 'armToBattery3', label: '去电池仓 3', icon: 'B3', tip: '如果不在原点，先回到工作原点。' },
      { cmd: 'armToUav', label: '去 M400 上方', icon: 'U', tip: '如果不在原点，先回到工作原点。' },
    ],
  },
  {
    key: 'jaw',
    title: '夹爪 / 电池作业',
    desc: '下探、抓取、释放',
    items: [
      { cmd: 'jawGrabFromBattSlot', label: '抓起电池仓电池', icon: 'G↓', tip: '机械臂已经移动到电池仓上方。' },
      { cmd: 'jawReleaseToBattSlot', label: '放回电池仓', icon: 'P↓', tip: '机械臂已经移动到电池仓上方。' },
      { cmd: 'jawGrabFromUav', label: '抓起 M400 电池', icon: 'G↑', tip: '机械臂已经移动到无人机上方。' },
      { cmd: 'jawReleaseToUav', label: '放下 M400 电池', icon: 'P↑', tip: '机械臂已经移动到无人机上方。' },
      { cmd: 'jawUavPower', label: 'M400 开关机', icon: '⏻', tip: '机械臂在 M400 上方，短按接长按。' },
      { cmd: 'jawUavMatch', label: 'M400 对频', icon: 'RF', tip: '机械臂在 M400 上方，按键长按 5 秒。' },
    ],
  },
  {
    key: 'nest',
    title: '机巢机构',
    desc: '升降、归中、收桨、夹爪状态',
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
   仿真引擎
   ============================================================ */

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

function clampAxis(num: number, value: number): number {
  const meta = ARM_AXIS_META[num]
  if (!meta) return value
  return Math.min(meta.max, Math.max(meta.min, value))
}

function mapLift(value: number): number {
  return 0.08 + (Number(value) / 260) * 0.65
}

interface Motion {
  entries: Array<[number, number]>
  starts: number[]
  elapsed: number
  duration: number
  resolve: () => void
  reject: (error: Error) => void
}

export function useArmRobot() {
  const axes = ref<number[]>([-120, -100, 320, 20, 0, 0, 0, 0])
  /** 夹爪开合目标 0（闭合）~1（张开），3D 内部再做缓动 */
  const jaw = ref(1)
  const slots = ref<boolean[]>([true, true, true])
  const uavBattery = ref(true)
  const carrying = ref<'slot' | 'uav' | null>(null)
  const uavOn = ref(false)
  const centered = ref(false)
  const folded = ref(false)
  const matching = ref(false)
  const pressing = ref(false)
  const coords = ref<InitialPositionItem[]>(DEFAULT_INITIAL_POSITIONS.map((item) => ({ ...item })))
  const jogScale = ref(0.5)
  /** 停机坪上是否有飞机（仿真开关，影响停机坪流程的前提） */
  const hasUav = ref(true)
  /** 起落架状态 */
  const gear = ref<'固定' | '释放'>('固定')
  /** 压缩机 / 遥控器 / 灯光 / 推流 */
  const ac = ref(false)
  const rc = ref(false)
  const light = ref(true)
  const live = ref(false)

  let motion: Motion | null = null
  const jogs: Record<number, number> = {}

  function animate(target: Record<number, number>, duration = 700): Promise<void> {
    return new Promise((resolve, reject) => {
      const entries = Object.entries(target)
        .map(([key, value]) => [Number(key), clampAxis(Number(key), value)] as [number, number])
        .filter(([num]) => Number.isFinite(num) && num >= 0 && num <= 7)
      if (!entries.length) {
        resolve()
        return
      }
      const starts = entries.map(([num]) => axes.value[num])
      motion = { entries, starts, elapsed: 0, duration: Math.max(1, duration), resolve, reject }
    })
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms))
  }

  function advance(dt: number): void {
    const running = motion
    if (running) {
      running.elapsed += dt * 1000
      const k = Math.min(1, running.elapsed / running.duration)
      const eased = easeInOutCubic(k)
      running.entries.forEach(([num, endValue], index) => {
        axes.value[num] = clampAxis(num, running.starts[index] + (endValue - running.starts[index]) * eased)
      })
      if (k >= 1) {
        motion = null
        running.resolve()
      }
      return
    }

    for (const key in jogs) {
      const num = Number(key)
      axes.value[num] = clampAxis(num, axes.value[num] + jogs[key] * JOG_SPEED[num] * jogScale.value * dt)
    }
  }

  let frameId = 0
  let lastFrame = performance.now()
  function frame(now: number): void {
    const dt = Math.min(0.05, (now - lastFrame) / 1000)
    lastFrame = now
    advance(dt)
    frameId = requestAnimationFrame(frame)
  }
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

  /* ---------- 位姿判断 ---------- */

  function nearPose(pose: { x: number; y: number }, tolerance = ARM_NEAR_POSE): boolean {
    return Math.hypot(axes.value[0] - pose.x, axes.value[1] - pose.y) <= tolerance
  }

  function findBatterySlot(): number {
    let best = -1
    let bestDistance = Infinity
    ARM_POSES.battery.forEach((pose, index) => {
      const distance = Math.hypot(axes.value[0] - pose.x, axes.value[1] - pose.y)
      if (distance < ARM_SLOT_TOL && distance < bestDistance) {
        best = index
        bestDistance = distance
      }
    })
    return best
  }

  function liftRaised(): boolean {
    return axes.value[3] >= 230
  }

  /** M400 电池在场景中的高度 → 夹爪取放时的 Z 轴坐标 */
  function uavPickZ(): number {
    const worldY = mapLift(axes.value[3]) + 0.6 + 0.2 + 0.48
    return clampAxis(2, ((worldY - 0.25) / 2.15) * 600)
  }

  function uavApproachZ(): number {
    return clampAxis(2, Math.max(430, uavPickZ() + 105))
  }

  /* ---------- 动作序列 ---------- */

  async function moveArmTo(target: { x: number; y: number; z: number }, duration = 700): Promise<void> {
    const currentZ = axes.value[2]
    const targetZ = clampAxis(2, target.z)
    const safeZ = clampAxis(2, Math.max(currentZ, targetZ, 420))

    if (Math.abs(safeZ - currentZ) > 4) {
      await animate({ 2: safeZ }, 440)
    }

    await animate({ 0: target.x, 1: target.y }, duration)

    if (Math.abs(targetZ - safeZ) > 4) {
      await animate({ 2: targetZ }, Math.max(360, duration * 0.78))
    } else {
      axes.value[2] = targetZ
    }
  }

  async function moveArmVerticalTo(z: number, duration = 600): Promise<void> {
    await animate({ 2: z }, duration)
  }

  async function press(seconds: number): Promise<void> {
    pressing.value = true
    try {
      await sleep(seconds * 1000)
    } finally {
      pressing.value = false
    }
  }

  async function armToHome(): Promise<void> {
    await moveArmTo(ARM_POSES.home, 950)
  }

  async function armHomeToZero(): Promise<void> {
    await moveArmTo(ARM_POSES.zero, 900)
  }

  async function armToBattery(index: number): Promise<void> {
    await moveArmTo(ARM_POSES.battery[index], 900)
  }

  async function armToUav(): Promise<void> {
    await moveArmTo({ x: ARM_POSES.uav.x, y: ARM_POSES.uav.y, z: uavApproachZ() }, 900)
  }

  async function jawGrabFromBattSlot(): Promise<void> {
    const index = findBatterySlot()
    if (index < 0) throw new Error('请先将机械臂移动到电池仓上方')
    if (!slots.value[index]) throw new Error('该电池仓没有电池')

    if (jaw.value < 0.5) {
      jaw.value = 1
      await sleep(220)
    }

    await moveArmVerticalTo(BATTERY_PICK_Z, 700)
    jaw.value = 0
    await sleep(360)

    slots.value[index] = false
    carrying.value = 'slot'
    await moveArmVerticalTo(BATTERY_PICK_Z + 90, 480)
  }

  async function jawReleaseToBattSlot(): Promise<void> {
    const index = findBatterySlot()
    if (index < 0) throw new Error('请先将机械臂移动到电池仓上方')
    if (!carrying.value) throw new Error('夹爪没有可放下的电池')

    await moveArmVerticalTo(BATTERY_PICK_Z + 60, 400)
    await moveArmVerticalTo(BATTERY_PICK_Z, 650)
    jaw.value = 1
    await sleep(340)

    slots.value[index] = true
    carrying.value = null
    await moveArmVerticalTo(BATTERY_PICK_Z + 100, 460)
  }

  async function jawGrabFromUav(): Promise<void> {
    if (carrying.value) throw new Error('夹爪已有物体')
    if (!nearPose(ARM_POSES.uav, ARM_SLOT_TOL)) throw new Error('请先将机械臂移动到 M400 上方')
    if (!uavBattery.value) throw new Error('M400 电池已取出')

    if (jaw.value < 0.5) {
      jaw.value = 1
      await sleep(220)
    }

    await moveArmVerticalTo(uavPickZ(), 720)
    jaw.value = 0
    await sleep(380)

    uavBattery.value = false
    carrying.value = 'uav'
    await moveArmVerticalTo(uavPickZ() + 90, 480)
  }

  async function jawReleaseToUav(): Promise<void> {
    if (!nearPose(ARM_POSES.uav, ARM_SLOT_TOL)) throw new Error('请先将机械臂移动到 M400 上方')
    if (!carrying.value) throw new Error('夹爪没有可放下的电池')

    await moveArmVerticalTo(uavPickZ() + 70, 430)
    await moveArmVerticalTo(uavPickZ(), 680)
    jaw.value = 1
    await sleep(360)

    uavBattery.value = true
    carrying.value = null
    await moveArmVerticalTo(uavPickZ() + 100, 480)
  }

  async function jawUavPower(): Promise<void> {
    if (carrying.value) throw new Error('夹爪携物时不能执行无人机按键动作')
    if (!nearPose(ARM_POSES.uav, ARM_SLOT_TOL)) throw new Error('请先将机械臂移动到 M400 上方')

    const z0 = axes.value[2]
    await animate({ 2: Math.max(90, z0 - 35) }, 260)
    await press(0.32)
    await animate({ 2: z0 }, 260)
    uavOn.value = !uavOn.value
  }

  async function jawUavMatch(): Promise<void> {
    if (carrying.value) throw new Error('夹爪携物时不能执行对频动作')
    if (!nearPose(ARM_POSES.uav, ARM_SLOT_TOL)) throw new Error('请先将机械臂移动到 M400 上方')

    const z0 = axes.value[2]
    await animate({ 2: Math.max(90, z0 - 30) }, 240)
    matching.value = true
    try {
      // 长按演示：1.8 秒代表长按过程
      await sleep(1800)
    } finally {
      matching.value = false
    }
    await animate({ 2: z0 }, 260)
  }

  async function liftUp(): Promise<void> {
    await animate({ 3: ARM_LIFT_UP }, 1100)
  }

  async function center(): Promise<void> {
    await animate({ 4: 80, 5: 80 }, 520)
    await sleep(300)
    await animate({ 4: 0, 5: 0 }, 620)
    centered.value = true
  }

  async function propeller(): Promise<void> {
    await animate({ 6: 72, 7: 72 }, 420)
    folded.value = !folded.value
    await sleep(440)
    await animate({ 6: 0, 7: 0 }, 420)
  }

  async function jawRelease(): Promise<void> {
    jaw.value = 1
    await sleep(380)
  }

  async function jawFixed(): Promise<void> {
    jaw.value = 0
    await sleep(420)
  }

  /* ---------- 停机坪流程 ---------- */

  async function requestLand(): Promise<void> {
    await animate({ 3: ARM_LIFT_UP }, 1100)
  }

  async function takeoffClosing(): Promise<void> {
    await animate({ 3: 0, 4: 0, 5: 0 }, 1100)
    centered.value = false
  }

  async function requestTakeoff(): Promise<void> {
    await animate({ 3: ARM_LIFT_UP, 6: 0, 7: 0 }, 1100)
    folded.value = false
    gear.value = '释放'
  }

  async function requestLandClose(): Promise<void> {
    if (axes.value[3] < ARM_LIFT_UP - 10) await animate({ 3: ARM_LIFT_UP }, 900)
    await animate({ 4: 80, 5: 80 }, 600)
    await sleep(240)
    await animate({ 4: 0, 5: 0 }, 520)
    centered.value = true
    gear.value = '固定'
    await animate({ 3: 0 }, 1100)
  }

  /* ---------- 单独功能（功能调试页签） ---------- */

  async function replaceBattery(): Promise<void> {
    await armToUav()
    await moveArmVerticalTo(uavPickZ(), 620)
    await moveArmVerticalTo(uavPickZ() + 90, 460)
    await armToBattery(1)
    await moveArmVerticalTo(BATTERY_PICK_Z, 620)
    await moveArmVerticalTo(BATTERY_PICK_Z + 90, 460)
    await armHomeToZero()
  }

  async function idle(ms = 560): Promise<void> {
    await sleep(ms)
  }

  const RUNNERS: Record<string, () => Promise<void>> = {
    armToHome,
    armHomeToZero,
    armWorkToZero: armHomeToZero,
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
    /* 停机坪流程 */
    requestLand,
    takeoffClosing,
    requestTakeoff,
    requestLandClose,
    /* 单独功能 */
    errRest: () => idle(520),
    clear: () => idle(420),
    matchStart: () => idle(520),
    power: () => idle(900),
    replace: replaceBattery,
    undercartRelease: async () => {
      gear.value = '释放'
      await idle(420)
    },
    undercartFixed: async () => {
      gear.value = '固定'
      await idle(420)
    },
    fingerOpen: async () => {
      jaw.value = 1
      await idle(300)
    },
    fingerClose: async () => {
      jaw.value = 0
      await idle(300)
    },
    rcOpen: async () => {
      rc.value = true
      await idle(220)
    },
    rcClose: async () => {
      rc.value = false
      await idle(220)
    },
    lightOff: async () => {
      light.value = false
      await idle(220)
    },
    uavPower: async () => {
      uavOn.value = !uavOn.value
      await idle(420)
    },
    liveOn: async () => {
      live.value = true
      await idle(220)
    },
    liveOff: async () => {
      live.value = false
      await idle(220)
    },
    acOpen: async () => {
      ac.value = true
      await idle(220)
    },
    acClose: async () => {
      ac.value = false
      await idle(220)
    },
  }

  /* ---------- 前提条件 ---------- */

  function preconditionError(cmd: string): string | null {
    switch (cmd) {
      case 'armHomeToZero':
        return nearPose(ARM_POSES.home, 170) ? null : '机械臂需先在 Home 点'
      case 'armWorkToZero':
        return nearPose(ARM_POSES.home, 170) ? '机械臂当前在 Home 点，请先执行 Home → 工作原点' : null
      case 'jawGrabFromBattSlot': {
        if (carrying.value) return '夹爪已有物体'
        const index = findBatterySlot()
        if (index < 0) return '请先将机械臂移动到电池仓上方'
        return slots.value[index] ? null : '该电池仓没有电池'
      }
      case 'jawReleaseToBattSlot': {
        if (findBatterySlot() < 0) return '请先将机械臂移动到电池仓上方'
        return carrying.value ? null : '夹爪没有可放下的电池'
      }
      case 'jawGrabFromUav':
        if (carrying.value) return '夹爪已有物体'
        if (!nearPose(ARM_POSES.uav, ARM_SLOT_TOL)) return '请先将机械臂移动到 M400 上方'
        return uavBattery.value ? null : 'M400 电池已取出'
      case 'jawReleaseToUav':
        if (!nearPose(ARM_POSES.uav, ARM_SLOT_TOL)) return '请先将机械臂移动到 M400 上方'
        return carrying.value ? null : '夹爪没有可放下的电池'
      case 'jawUavPower':
        if (carrying.value) return '夹爪携物时不能执行无人机按键动作'
        return nearPose(ARM_POSES.uav, ARM_SLOT_TOL) ? null : '请先将机械臂移动到 M400 上方'
      case 'jawUavMatch':
        if (carrying.value) return '夹爪携物时不能执行对频动作'
        return nearPose(ARM_POSES.uav, ARM_SLOT_TOL) ? null : '请先将机械臂移动到 M400 上方'
      case 'center':
        return liftRaised() ? null : '停机坪还没升起'
      case 'Propeller':
        if (!liftRaised()) return '停机坪还没升起'
        return centered.value ? null : '需先执行「执行一次归中」'
      case 'jawRelease':
        return carrying.value ? '夹爪携物时请使用对应的放下命令' : null
      case 'requestLand':
        return hasUav.value ? '停机坪上有飞机，请使用「升起并松开起落架」' : null
      case 'takeoffClosing':
        return hasUav.value ? '停机坪上有飞机，请使用「归中并下降」' : null
      case 'requestTakeoff':
        return hasUav.value ? null : '停机坪上没有飞机'
      case 'requestLandClose':
        return hasUav.value ? null : '停机坪上没有飞机'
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
    axes.value = [-120, -100, 320, 20, 0, 0, 0, 0]
    jaw.value = 1
    slots.value = [true, true, true]
    uavBattery.value = true
    carrying.value = null
    uavOn.value = false
    centered.value = false
    folded.value = false
    matching.value = false
    pressing.value = false
    hasUav.value = true
    gear.value = '固定'
    ac.value = false
    rc.value = false
    light.value = true
    live.value = false
    resetCoords()
  }

  return {
    axes,
    jaw,
    slots,
    uavBattery,
    carrying,
    uavOn,
    centered,
    folded,
    matching,
    pressing,
    coords,
    jogScale,
    hasUav,
    gear,
    ac,
    rc,
    light,
    live,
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
