<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppConfirm from '@/components/AppConfirm.vue'
import AppIcon from '@/components/AppIcon.vue'
import ArmScene from '@/components/arm/ArmScene.vue'
import {
  fetchAxisPositions,
  fetchInitialPositions,
  jobDebug,
  saveInitialPosition,
  stepDebug,
} from '@/api/endpoints'
import type { InitialPositionItem } from '@/api/types'
import {
  ARM_AXIS_META,
  ARM_COMMAND_GROUPS,
  ARM_COMMANDS,
  ARM_POSES,
  buildMarkers,
  parseCoordName,
  useArmRobot,
  type ArmCommand,
} from '@/composables/armRobot'
import { useToast } from '@/composables/toast'
import { useNestStore } from '@/stores/nest'

type TabKey = 'step' | 'jog' | 'feature' | 'coord'
type SceneView = 'iso' | 'top' | 'front'
type ConsoleMode = 'sim' | 'live'

interface ConsoleLog {
  id: number
  time: string
  type: 'request' | 'success' | 'error' | 'info'
  title: string
  detail: string
}

interface FeatureCard {
  key: string
  title: string
  desc: string
  state: string
  on: boolean
  metrics: Array<{ label: string; value: string }>
  commands: ArmCommand[]
}

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'feature', label: '功能调试' },
  { key: 'jog', label: '点动调试' },
  { key: 'step', label: '单步调试' },
  { key: 'coord', label: '坐标' },
]

const COMMAND_MAP = new Map(ARM_COMMANDS.map((item) => [item.cmd, item]))

const VIEWS: Array<{ key: SceneView; label: string }> = [
  { key: 'iso', label: '总览' },
  { key: 'top', label: '俯视' },
  { key: 'front', label: '正视' },
]

const JOG_KEYS: Record<string, [number, number]> = {
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  ArrowUp: [1, -1],
  ArrowDown: [1, 1],
  PageUp: [2, 1],
  PageDown: [2, -1],
}

const toast = useToast()
const nestStore = useNestStore()

const {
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
  applyAxisPositions,
  setCoords,
  setCoordValue,
  resetCoords,
  jogStart,
  jogStop,
  jogStopAll,
  preconditionError,
  runCommand,
} = useArmRobot()

const tab = ref<TabKey>('feature')
const mode = ref<ConsoleMode>('sim')
const sceneRef = ref<InstanceType<typeof ArmScene> | null>(null)
const sceneView = ref<SceneView>('iso')
const coordTab = ref<'axes' | 'init'>('axes')
const coordQuery = ref('')
const lastAxisTime = ref('')

const busy = ref(false)
const busyCmd = ref('')
const activeJog = ref<number | null>(null)
const jogDirection = ref(0)
const jogMode = ref<'hold' | 'pulse'>('hold')
const autoPoll = ref(true)
const loadingAxis = ref(false)
const loadingInit = ref(false)

const hoverCommand = ref<ArmCommand | null>(null)
const selectedGroup = ref('')
const targetMarker = ref<{ x: number; y: number } | null>(null)
const pendingCommand = ref<ArmCommand | null>(null)
const baseline = ref<number[] | null>(null)
const drafts = ref<Record<string, string>>({})
const logs = ref<ConsoleLog[]>([])
const LOG_COLLAPSED_KEY = 'machine:debug-log-collapsed'
const logCollapsed = ref(localStorage.getItem(LOG_COLLAPSED_KEY) === '1')

let logSeed = 0
let pollTimer = 0
let pollInFlight = false
let jogChain: Promise<void> = Promise.resolve()

/* ---------------- 计算属性 ---------------- */

const modeText = computed(() => (mode.value === 'live' ? '实机接口' : '本地仿真'))

const gripText = computed(() => {
  if (carrying.value) return '夹持电池'
  return jaw.value > 0.5 ? '张开' : '闭合'
})

const liftText = computed(() => {
  const value = axes.value[3]
  if (value >= 230) return '已升起'
  if (value <= 40) return '已降落'
  return '升降中'
})

const markers = computed(() => buildMarkers(coords.value, selectedGroup.value))

const filteredCoords = computed(() => {
  const query = coordQuery.value.trim().toLowerCase()
  if (!query) return coords.value
  return coords.value.filter(
    (item) => item.name.toLowerCase().includes(query) || String(item.id).includes(query),
  )
})

const hoverTip = computed(() => {
  const command = hoverCommand.value
  if (!command) return '点击动作按钮下发指令；仿真模式会先在本地校验前提条件。'
  const reason = simBlocked(command.cmd)
  return reason ? `${command.tip} 当前不满足：${reason}` : command.tip
})

const pendingDetail = computed(() => {
  const command = pendingCommand.value
  if (!command) return ''
  return `${command.tip} 指令会直接驱动机构，请确认作业区无人、夹爪与电池状态安全。`
})

const statusChips = computed(() => {
  const status = nestStore.runStatus
  return [
    {
      label: '工作状态',
      value: status ? (status.workStatus === 1 ? '运行中' : status.workStatus === 2 ? '故障' : '空闲') : '—',
      tone: status?.workStatus === 2 ? 'danger' : '',
    },
    { label: '停机坪', value: status ? nestStore.liftText : '—', tone: '' },
    { label: '舱门', value: status ? nestStore.doorText : '—', tone: status?.door === 50 ? 'danger' : '' },
    { label: '急停', value: status ? (status.emgStop ? '已触发' : '正常') : '—', tone: status?.emgStop ? 'danger' : 'ok' },
  ]
})

const componentChips = computed(() => {
  const chips = [{ label: `夹爪：${gripText.value}`, on: Boolean(carrying.value) }]
  slots.value.forEach((has, index) => {
    chips.push({ label: `电池仓${index + 1}：${has ? '有电池' : '空'}`, on: has })
  })
  chips.push({ label: `M400 电池：${uavBattery.value ? '有' : '无'}`, on: uavBattery.value })
  chips.push({ label: `M400 ${uavOn.value ? '开机' : '关机'}`, on: uavOn.value })
  chips.push({ label: `已归中：${centered.value ? '是' : '否'}`, on: centered.value })
  chips.push({ label: `已收桨：${folded.value ? '是' : '否'}`, on: folded.value })
  chips.push({ label: `停机坪：${liftText.value}`, on: axes.value[3] >= 230 })
  return chips
})

/** 按机构组织的功能验证卡片：当前状态 + 实时读数 + 单功能按钮 */
const featureCards = computed<FeatureCard[]>(() => {
  const pick = (cmds: string[]): ArmCommand[] =>
    cmds.map((cmd) => COMMAND_MAP.get(cmd)).filter((item): item is ArmCommand => Boolean(item))

  return [
    {
      key: 'jaw',
      title: '夹爪',
      desc: '开合 / 夹持',
      state: gripText.value,
      on: Boolean(carrying.value) || jaw.value > 0.5,
      metrics: [
        { label: '开合', value: jaw.value > 0.5 ? '张开' : '闭合' },
        { label: '夹持', value: carrying.value ? '有电池' : '空' },
      ],
      commands: pick(['jawRelease', 'jawFixed']),
    },
    {
      key: 'lift',
      title: '停机坪升降',
      desc: '平台推力 / 高度',
      state: liftText.value,
      on: axes.value[3] >= 230,
      metrics: [{ label: '高度', value: `${Math.round(axes.value[3])}` }],
      commands: pick(['liftUp']),
    },
    {
      key: 'center',
      title: '归中机构',
      desc: '两侧推杆同步靠拢',
      state: centered.value ? '已归中' : '未归中',
      on: centered.value,
      metrics: [
        { label: 'X', value: `${Math.round(axes.value[4])}` },
        { label: 'Y', value: `${Math.round(axes.value[5])}` },
      ],
      commands: pick(['center']),
    },
    {
      key: 'prop',
      title: '收桨机构',
      desc: '桨叶收拢 / 展开',
      state: folded.value ? '已收桨' : '桨叶展开',
      on: folded.value,
      metrics: [
        { label: 'X', value: `${Math.round(axes.value[6])}` },
        { label: 'Y', value: `${Math.round(axes.value[7])}` },
      ],
      commands: pick(['Propeller']),
    },
    {
      key: 'uav',
      title: 'M400 按键',
      desc: '开关机 / 对频',
      state: uavOn.value ? '已开机' : '关机',
      on: uavOn.value,
      metrics: [{ label: '电池', value: uavBattery.value ? '在位' : '已取下' }],
      commands: pick(['jawUavPower', 'jawUavMatch']),
    },
  ]
})

/* ---------------- 日志 ---------------- */

function pushLog(type: ConsoleLog['type'], title: string, detail = ''): void {
  logs.value.unshift({
    id: (logSeed += 1),
    time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
    type,
    title,
    detail,
  })
  if (logs.value.length > 60) logs.value.pop()
}

function toggleLog(): void {
  logCollapsed.value = !logCollapsed.value
}

function clearLogs(): void {
  logs.value = []
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

/* ---------------- 模式 / 数据同步 ---------------- */

async function switchMode(next: ConsoleMode): Promise<void> {
  if (busy.value || activeJog.value !== null) {
    toast.warning('动作执行中，暂不能切换数据源')
    return
  }
  if (mode.value === next) return
  mode.value = next
  pushLog(
    'info',
    next === 'live' ? '切换到实机模式' : '切换到本地仿真',
    next === 'live' ? '3D 由 /api/getAxisPosition 轮询驱动' : '使用本地动画，不访问设备',
  )
  if (next === 'live') {
    await Promise.all([readAxis(true), loadInitial(true)])
    startPolling()
  } else {
    stopPolling()
    resetCoords()
  }
}

async function readAxis(notify = false): Promise<boolean> {
  if (mode.value === 'sim') {
    if (notify) toast.info('仿真模式：坐标由本地动画生成')
    return true
  }
  if (notify) loadingAxis.value = true
  try {
    const list = await fetchAxisPositions()
    if (!list.length) throw new Error('接口未返回轴坐标')
    applyAxisPositions(list)
    lastAxisTime.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    if (notify) {
      toast.success('轴坐标已刷新', `共 ${list.length} 个轴`)
      pushLog('success', '轴坐标读取完成', `共 ${list.length} 个轴`)
    }
    return true
  } catch (error) {
    if (notify) {
      const message = error instanceof Error ? error.message : '读取失败'
      toast.apiError('轴坐标读取失败', error, message)
      pushLog('error', '轴坐标读取失败', message)
    }
    return false
  } finally {
    if (notify) loadingAxis.value = false
  }
}

async function loadInitial(notify = false): Promise<void> {
  if (mode.value === 'sim') {
    resetCoords()
    if (notify) toast.info('已恢复仿真初始坐标')
    return
  }
  loadingInit.value = true
  try {
    const list = await fetchInitialPositions()
    if (!list.length) throw new Error('接口未返回初始坐标')
    setCoords(list)
    if (notify) {
      toast.success('初始坐标已读取', `共 ${list.length} 项`)
      pushLog('success', '初始坐标读取完成', `共 ${list.length} 项`)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '读取失败'
    toast.apiError('初始坐标读取失败', error, message)
    pushLog('error', '初始坐标读取失败', message)
  } finally {
    loadingInit.value = false
  }
}

async function refreshAll(): Promise<void> {
  if (mode.value === 'live') {
    await Promise.all([readAxis(true), loadInitial(true)])
    return
  }
  resetCoords()
  toast.info('仿真数据已重置')
  pushLog('info', '重置仿真数据', '轴坐标 / 初始坐标 / 夹爪与电池')
}

function startPolling(): void {
  if (pollTimer || mode.value !== 'live') return
  pollTimer = window.setInterval(() => void pollAxis(), 700)
}

function stopPolling(): void {
  if (pollTimer) window.clearInterval(pollTimer)
  pollTimer = 0
}

async function pollAxis(): Promise<void> {
  if (pollInFlight || !autoPoll.value || mode.value !== 'live') return
  pollInFlight = true
  try {
    const list = await fetchAxisPositions()
    if (list.length) applyAxisPositions(list)
  } catch {
    /* 轮询失败静默，避免连续弹窗 */
  } finally {
    pollInFlight = false
  }
}

/* ---------------- 单步调试 ---------------- */

function simBlocked(cmd: string): string {
  if (mode.value !== 'sim') return ''
  return preconditionError(cmd) ?? ''
}

function commandTarget(cmd: string): { x: number; y: number } | null {
  switch (cmd) {
    case 'armToHome':
      return { x: ARM_POSES.home.x, y: ARM_POSES.home.y }
    case 'armHomeToZero':
    case 'armWorkToZero':
      return { x: ARM_POSES.zero.x, y: ARM_POSES.zero.y }
    case 'armToBattery1':
      return { x: ARM_POSES.battery[0].x, y: ARM_POSES.battery[0].y }
    case 'armToBattery2':
      return { x: ARM_POSES.battery[1].x, y: ARM_POSES.battery[1].y }
    case 'armToBattery3':
      return { x: ARM_POSES.battery[2].x, y: ARM_POSES.battery[2].y }
    case 'armToUav':
      return { x: ARM_POSES.uav.x, y: ARM_POSES.uav.y }
    case 'jawGrabFromBattSlot':
    case 'jawReleaseToBattSlot': {
      const nearest = ARM_POSES.battery.reduce((best, pose) => {
        const distance = Math.hypot(pose.x - axes.value[0], pose.y - axes.value[1])
        return !best || distance < best.distance ? { pose, distance } : best
      }, null as { pose: { x: number; y: number; z: number }; distance: number } | null)
      return nearest ? { x: nearest.pose.x, y: nearest.pose.y } : { x: ARM_POSES.battery[1].x, y: ARM_POSES.battery[1].y }
    }
    case 'jawGrabFromUav':
    case 'jawReleaseToUav':
    case 'jawUavPower':
    case 'jawUavMatch':
      return { x: ARM_POSES.uav.x, y: ARM_POSES.uav.y }
    case 'liftUp':
    case 'center':
    case 'Propeller':
      return { x: ARM_POSES.uav.x, y: ARM_POSES.uav.y }
    case 'jawRelease':
    case 'jawFixed':
      return { x: axes.value[0], y: axes.value[1] }
    default:
      return null
  }
}

function focusAction(command: ArmCommand): void {
  const focus = commandTarget(command.cmd) ?? { x: axes.value[0], y: axes.value[1] }
  targetMarker.value = focus
  sceneRef.value?.focusOn(focus.x, focus.y)
}

function requestCommand(command: ArmCommand): void {
  if (busy.value) {
    toast.warning('指令执行中', busyCmd.value)
    return
  }
  releaseJog()
  focusAction(command)
  if (mode.value === 'live') {
    pendingCommand.value = command
    return
  }
  void executeStep(command)
}

function confirmPending(): void {
  const command = pendingCommand.value
  if (command) void executeStep(command)
}

function closePending(): void {
  pendingCommand.value = null
}

function applyLiveIntent(cmd: string): void {
  if (cmd === 'jawGrabFromBattSlot' || cmd === 'jawGrabFromUav' || cmd === 'jawFixed') {
    jaw.value = 0
    return
  }
  if (cmd.startsWith('jawRelease') || cmd === 'jawRelease') {
    jaw.value = 1
  }
}

async function waitForMotion(cmd: string): Promise<void> {
  const moving = /^arm|liftUp|center|Propeller/.test(cmd)
  if (!moving) {
    await sleep(600)
    return
  }
  await sleep(350)
  let last = ''
  let moved = false
  let stable = 0
  let failures = 0
  const start = performance.now()
  while (performance.now() - start < 9000) {
    if (await readAxis(false)) {
      failures = 0
      const signature = axes.value.slice(0, 8).map((value) => Math.round(value)).join(',')
      if (signature !== last) {
        last = signature
        moved = true
        stable = 0
      } else if (moved) {
        stable += 1
        if (stable >= 3) break
      }
    } else {
      failures += 1
      if (failures >= 2) break
    }
    await sleep(400)
  }
}

async function executeStep(command: ArmCommand): Promise<void> {
  pendingCommand.value = null
  busy.value = true
  busyCmd.value = command.cmd
  focusAction(command)
  pushLog(
    'request',
    `执行单步 · ${command.label}`,
    mode.value === 'live' ? `POST /api/stepDebug { cmd: "${command.cmd}" }` : `仿真执行 ${command.cmd}`,
  )

  try {
    if (mode.value === 'sim') {
      await runCommand(command.cmd)
    } else {
      await stepDebug({ cmd: command.cmd, data: {} })
      applyLiveIntent(command.cmd)
      await waitForMotion(command.cmd)
    }
    pushLog('success', `${command.label} 完成`, command.cmd)
    toast.success('动作完成', command.label)
  } catch (error) {
    const message = error instanceof Error ? error.message : '执行失败'
    pushLog('error', `${command.label} 失败`, message)
    toast.apiError('单步执行失败', error, message)
  } finally {
    busy.value = false
    busyCmd.value = ''
    window.setTimeout(() => {
      if (!busy.value) targetMarker.value = null
    }, 800)
  }
}

/* ---------------- 点动调试 ---------------- */

function queueJog(num: number, enable: boolean, direction: number): void {
  jogChain = jogChain
    .catch(() => undefined)
    .then(async () => {
      try {
        await jobDebug({ num, enable, direction })
        if (!enable) pushLog('success', `点动停止 · ${ARM_AXIS_META[num].name}`, `num: ${num} · direction: ${direction}`)
      } catch (error) {
        const message = error instanceof Error ? error.message : '点动指令失败'
        pushLog('error', `点动${enable ? '启动' : '停止'}失败`, message)
        toast.apiError('点动指令失败', error, message)
      }
    })
}

function jogDown(num: number, direction: number): void {
  if (busy.value) {
    toast.warning('单步指令执行中，无法点动')
    return
  }
  if (activeJog.value !== null) return
  activeJog.value = num
  jogDirection.value = direction
  if (mode.value === 'sim') {
    jogStart(num, direction)
  } else {
    queueJog(num, true, direction)
    startPolling()
    pushLog('request', `点动启动 · ${ARM_AXIS_META[num].name}`, `num: ${num} · direction: ${direction}`)
  }
  if (jogMode.value === 'pulse') window.setTimeout(() => jogUp(num), 300)
}

function jogUp(num: number): void {
  if (activeJog.value !== num) return
  const direction = jogDirection.value
  activeJog.value = null
  if (mode.value === 'sim') jogStop(num)
  else queueJog(num, false, direction)
}

function releaseJog(): void {
  const num = activeJog.value
  if (num === null) return
  jogUp(num)
}

function stopAllJog(): void {
  releaseJog()
  jogStopAll()
  if (mode.value === 'live') {
    for (const meta of ARM_AXIS_META) queueJog(meta.num, false, 0)
  } else {
    pushLog('info', '停止全部点动', '本地仿真已停止')
  }
}

function onJogPointerDown(event: PointerEvent, num: number, direction: number): void {
  if (event.button !== 0) return
  event.preventDefault()
  const target = event.currentTarget as HTMLElement | null
  try {
    target?.setPointerCapture(event.pointerId)
  } catch {
    /* 部分浏览器不支持，忽略 */
  }
  jogDown(num, direction)
}

/* ---------------- 键盘与窗口事件 ---------------- */

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (activeJog.value !== null) stopAllJog()
    return
  }
  if (tab.value !== 'jog' || event.repeat) return
  const key = JOG_KEYS[event.key]
  if (!key) return
  const target = event.target as HTMLElement | null
  if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return
  event.preventDefault()
  jogDown(key[0], key[1])
}

function onKeyUp(event: KeyboardEvent): void {
  const key = JOG_KEYS[event.key]
  if (!key) return
  jogUp(key[0])
}

function onVisibilityChange(): void {
  if (document.hidden) releaseJog()
}

function switchView(view: SceneView): void {
  sceneView.value = view
  sceneRef.value?.setView(view)
}

/* ---------------- 初始坐标 ---------------- */

/** 名称里可能带空格（「机械臂 X 轴」），匹配前先去掉空白 */
function axisIndexForName(name: string): number {
  const compact = name.replace(/\s+/g, '')
  const arm = compact.match(/机械臂([XYZ])轴/)
  if (arm) return 'XYZ'.indexOf(arm[1])
  if (/升降平台/.test(compact)) return 3
  const center = compact.match(/(归中|收桨)([XY])轴/)
  if (center) return (center[1] === '归中' ? 4 : 6) + 'XY'.indexOf(center[2])
  return -1
}

/** 轴坐标接口即实时坐标：直接取轮询到的轴值 */
function liveText(coord: InitialPositionItem): string {
  const index = axisIndexForName(coord.name)
  if (index < 0) return '—'
  return String(Math.round(axes.value[index]))
}

function liveDelta(coord: InitialPositionItem): string {
  const index = axisIndexForName(coord.name)
  if (index < 0) return ''
  const value = deltaOf(index)
  if (!value) return ''
  return `${value > 0 ? '+' : ''}${value}`
}

function groupOf(name: string): string {
  return parseCoordName(name)?.group ?? ''
}

function toggleGroup(name: string): void {
  if (!name) return
  selectedGroup.value = selectedGroup.value === name ? '' : name
}

function useCurrent(coord: InitialPositionItem): void {
  const index = axisIndexForName(coord.name)
  if (index < 0) return
  drafts.value[coord.id] = String(Math.round(axes.value[index]))
}

function resetDraft(coord: InitialPositionItem): void {
  drafts.value[coord.id] = coord.defaultPosition
}

async function writeCoord(coord: InitialPositionItem): Promise<void> {
  const value = (drafts.value[coord.id] ?? '').trim()
  if (!value || !Number.isFinite(Number(value))) {
    toast.warning('请输入有效坐标')
    return
  }
  if (mode.value === 'sim') {
    setCoordValue(coord.id, value)
    toast.success('已写入仿真坐标', `${coord.name} = ${value}`)
    pushLog('success', '写入初始坐标（仿真）', `${coord.name} = ${value}`)
    return
  }
  busy.value = true
  try {
    await saveInitialPosition(coord.id, value)
    setCoordValue(coord.id, value)
    toast.success('初始坐标已写入', `${coord.name} = ${value}`)
    pushLog('success', '写入初始坐标', `${coord.name} = ${value}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : '写入失败'
    toast.apiError('写入初始坐标失败', error, message)
    pushLog('error', '写入初始坐标失败', message)
  } finally {
    busy.value = false
  }
}

/* ---------------- 作业前基准 ---------------- */

function deltaOf(num: number): number | null {
  if (!baseline.value) return null
  return Math.round(axes.value[num] - baseline.value[num])
}

function axisDeltaText(num: number): string {
  const value = deltaOf(num)
  if (value === null) return '—'
  return `${value > 0 ? '+' : ''}${value}`
}

/** 各轴在量程内的位置，用于行程条 */
function axisPercent(num: number): number {
  const meta = ARM_AXIS_META[num]
  const ratio = ((axes.value[num] - meta.min) / (meta.max - meta.min)) * 100
  return Math.max(0, Math.min(100, Math.round(ratio)))
}

function recordBaseline(): void {
  baseline.value = axes.value.slice(0, 8)
  toast.success('已记录作业前基准', '实时坐标旁会显示相对基准的 Δ')
}

function clearBaseline(): void {
  baseline.value = null
  toast.info('已清除基准', '实时坐标不再显示 Δ')
}

/* ---------------- 生命周期 ---------------- */

watch(tab, (next, previous) => {
  if (previous === 'jog' && next !== 'jog') releaseJog()
  if (next === 'jog' && mode.value === 'live') startPolling()
})

watch(logCollapsed, (collapsed) => {
  localStorage.setItem(LOG_COLLAPSED_KEY, collapsed ? '1' : '0')
})

watch(mode, (next) => {
  if (next === 'sim') stopPolling()
})

watch(
  coords,
  (list) => {
    const next: Record<string, string> = {}
    for (const item of list) next[item.id] = item.realPosition
    drafts.value = next
  },
  { immediate: true, deep: true },
)

onMounted(() => {
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', releaseJog)
  window.addEventListener('pointerup', releaseJog)
  document.addEventListener('visibilitychange', onVisibilityChange)
  pushLog('info', '调试台就绪', '默认本地仿真；切换实机模式后由设备坐标驱动 3D')
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', releaseJog)
  window.removeEventListener('pointerup', releaseJog)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  releaseJog()
  stopPolling()
})
</script>

<template>
  <div class="arm-console">
    <section class="stage-wrap">
      <ArmScene
        ref="sceneRef"
        :axes="axes"
        :jaw="jaw"
        :prop-fold="folded ? 1 : 0"
        :slots="slots"
        :uav-battery="uavBattery"
        :carrying="carrying"
        :uav-on="uavOn"
        :matching="matching"
        :pressing="pressing"
        :markers="markers"
        :target="targetMarker"
      />

      <div class="stage-top">
        <div class="stage__views">
          <button
            v-for="view in VIEWS"
            :key="view.key"
            type="button"
            :class="{ 'is-active': sceneView === view.key }"
            @click="switchView(view.key)"
          >
            {{ view.label }}
          </button>
        </div>

        <div class="stage-mode">
          <div class="seg">
            <button type="button" :class="{ 'is-on': mode === 'sim' }" @click="switchMode('sim')">模拟</button>
            <button type="button" :class="{ 'is-on': mode === 'live' }" @click="switchMode('live')">实机</button>
          </div>
          <span class="mode-pill" :class="{ 'is-live': mode === 'live' }">{{ modeText }}</span>
        </div>
      </div>

      <span v-if="busy" class="stage-busy">执行中 · {{ busyCmd }}</span>

      <div class="stage-bottom">
        <div class="scene-status">
          <span v-for="chip in statusChips" :key="chip.label" class="status-chip" :class="chip.tone">
            <i />{{ chip.label }}<b>{{ chip.value }}</b>
          </span>
          <button
            class="icon-button"
            type="button"
            title="读取设备数据"
            :disabled="loadingAxis || loadingInit"
            @click="refreshAll"
          >
            <AppIcon name="refresh" :size="14" :class="{ spin: loadingAxis || loadingInit }" />
          </button>
        </div>

        <div class="chips">
          <span v-for="chip in componentChips" :key="chip.label" class="chip" :class="{ 'is-on': chip.on }">
            {{ chip.label }}
          </span>
        </div>
      </div>
    </section>

    <aside class="console">
        <section class="card debug-card">
          <nav class="console__tabs">
            <button
              v-for="item in TABS"
              :key="item.key"
              type="button"
              :class="{ 'is-active': tab === item.key }"
              @click="tab = item.key"
            >
              {{ item.label }}
            </button>
          </nav>

      <div class="console__body">
        <div v-show="tab === 'step'" class="pane">
          <div class="hint-strip">
            <b>{{ hoverCommand?.cmd || 'stepDebug' }}</b>
            <span>{{ hoverTip }}</span>
          </div>

          <section v-for="group in ARM_COMMAND_GROUPS" :key="group.key" class="step-group">
            <header class="group-head">
              <span>{{ group.title }}</span>
              <small>{{ group.desc }}</small>
            </header>
            <div class="step-grid">
              <button
                v-for="item in group.items"
                :key="item.cmd"
                type="button"
                class="step-btn"
                :class="{ 'is-busy': busyCmd === item.cmd, 'is-blocked': simBlocked(item.cmd) }"
                :disabled="busy"
                :title="simBlocked(item.cmd) || item.tip"
                @mouseenter="hoverCommand = item"
                @mouseleave="hoverCommand = null"
                @focus="hoverCommand = item"
                @click="requestCommand(item)"
              >
                <span class="step-icon">{{ item.icon }}</span>
                <span class="step-copy">
                  <b>{{ item.label }}</b>
                  <small>{{ item.cmd }}</small>
                </span>
              </button>
            </div>
          </section>

          <p class="micro-note">
            虚线按钮 = 仿真模式下当前不满足前提条件（悬停可看原因）；实机模式以设备返回为准。
          </p>
        </div>

        <div v-show="tab === 'jog'" class="pane">
          <div class="hint-strip">
            <b>jobDebug</b>
            <span>按住按钮点动，松开立即发送 enable:false；失焦、ESC、切页也会停止。</span>
          </div>

          <div class="jog-toolbar">
            <label>
              操作方式
              <select v-model="jogMode">
                <option value="hold">按住连续移动</option>
                <option value="pulse">点按微步 0.3s</option>
              </select>
            </label>
            <label class="jog-speed">
              点动速度
              <input v-model.number="jogScale" type="range" min="0.1" max="1" step="0.05" />
            </label>
          </div>

          <div class="jog-list">
            <div v-for="meta in ARM_AXIS_META" :key="meta.num" class="jog-row">
              <span class="jog-index">{{ meta.num }}</span>
              <div class="jog-name">
                <b>{{ meta.name }}</b>
                <small>{{ meta.neg }} / {{ meta.pos }}</small>
              </div>
              <button
                type="button"
                class="jog-btn"
                :class="{ 'is-pressed': activeJog === meta.num && jogDirection === -1 }"
                :disabled="busy"
                @pointerdown="onJogPointerDown($event, meta.num, -1)"
                @pointerup="jogUp(meta.num)"
                @pointercancel="jogUp(meta.num)"
              >
                ◀ {{ meta.neg }}
              </button>
              <b class="jog-value">{{ Math.round(axes[meta.num]) }}</b>
              <button
                type="button"
                class="jog-btn"
                :class="{ 'is-pressed': activeJog === meta.num && jogDirection === 1 }"
                :disabled="busy"
                @pointerdown="onJogPointerDown($event, meta.num, 1)"
                @pointerup="jogUp(meta.num)"
                @pointercancel="jogUp(meta.num)"
              >
                {{ meta.pos }} ▶
              </button>
            </div>
          </div>

          <button class="stop-button" type="button" :disabled="activeJog === null" @click="stopAllJog">
            全部停止<span>ESC</span>
          </button>
          <p class="micro-note">
            键盘：←→ X 轴，↑↓ Y 轴，PageUp / PageDown Z 轴，松开即停。<br />
            典型示教：点动到位 → 切到「坐标调整」点「取当前」→「写入」。
          </p>
        </div>

        <div v-show="tab === 'feature'" class="pane">
          <div class="hint-strip">
            <b>stepDebug</b>
            <span>逐个机构验证功能：显示当前状态与实时读数；虚线按钮表示仿真模式下前提条件不满足。</span>
          </div>

          <div class="chips feature-status">
            <span v-for="chip in componentChips" :key="chip.label" class="chip" :class="{ 'is-on': chip.on }">
              {{ chip.label }}
            </span>
          </div>

          <section v-for="card in featureCards" :key="card.key" class="feature-card">
            <header class="feature-card__hd">
              <div class="feature-card__title">
                <b>{{ card.title }}</b>
                <small>{{ card.desc }}</small>
              </div>
              <span class="feature-state" :class="{ 'is-on': card.on }">{{ card.state }}</span>
            </header>

            <div class="feature-metrics">
              <span v-for="metric in card.metrics" :key="metric.label">
                {{ metric.label }}<b>{{ metric.value }}</b>
              </span>
            </div>

            <div class="feature-actions">
              <button
                v-for="item in card.commands"
                :key="item.cmd"
                type="button"
                class="feature-btn"
                :class="{ 'is-busy': busyCmd === item.cmd, 'is-blocked': simBlocked(item.cmd) }"
                :disabled="busy"
                :title="simBlocked(item.cmd) || item.tip"
                @click="requestCommand(item)"
              >
                <span>{{ item.label }}</span>
                <small>{{ item.cmd }}</small>
              </button>
            </div>
          </section>

          <p class="micro-note">与「单步调试」下发同一套指令，这里按机构聚合，便于逐个功能验收。</p>
        </div>

        <div v-show="tab === 'coord'" class="pane">
          <div class="coord-head">
            <div class="seg seg--sm">
              <button type="button" :class="{ 'is-on': coordTab === 'axes' }" @click="coordTab = 'axes'">
                实时轴坐标
              </button>
              <button type="button" :class="{ 'is-on': coordTab === 'init' }" @click="coordTab = 'init'">
                坐标调整
              </button>
            </div>
            <span class="micro-note">{{ lastAxisTime ? `更新于 ${lastAxisTime}` : '尚未读取轴坐标' }}</span>
          </div>

          <div v-show="coordTab === 'axes'">
            <div class="pane-tools">
              <button class="tiny-button" type="button" :disabled="loadingAxis" @click="readAxis(true)">
                <AppIcon name="refresh" :size="12" :class="{ spin: loadingAxis }" />批量获取坐标
              </button>
              <button class="tiny-button" type="button" @click="recordBaseline">记录基准</button>
              <button v-if="baseline" class="tiny-button" type="button" @click="clearBaseline">清除基准</button>
              <label
                class="auto-poll"
                :title="mode === 'live' ? '每 700ms 同步轴坐标接口' : '切到实机模式才会实时同步'"
              >
                <input v-model="autoPoll" type="checkbox" :disabled="mode === 'sim'" />自动轮询
              </label>
            </div>

            <div class="axis-grid">
              <div v-for="meta in ARM_AXIS_META" :key="meta.num" class="axis-card">
                <span class="axis-card__n">轴 {{ meta.num }}</span>
                <b class="axis-card__name">{{ meta.name }}</b>
                <strong class="axis-card__value">{{ Math.round(axes[meta.num]) }}</strong>
                <span class="axis-card__row">
                  <i>Δ {{ axisDeltaText(meta.num) }}</i>
                  <em>{{ axisPercent(meta.num) }}%</em>
                </span>
                <span class="axis-card__bar"><i :style="{ width: `${axisPercent(meta.num)}%` }" /></span>
              </div>
            </div>
            <p class="hint">Δ 为相对「记录基准」的变化量；行程条按各轴量程计算。</p>
          </div>

          <div v-show="coordTab === 'init'">
            <div class="pane-tools">
              <button class="tiny-button" type="button" :disabled="loadingInit" @click="loadInitial(true)">
                <AppIcon name="refresh" :size="12" :class="{ spin: loadingInit }" />读取初始坐标
              </button>
              <label class="coord-search">
                <AppIcon name="search" :size="13" />
                <input v-model="coordQuery" type="text" placeholder="搜索名称 / ID" />
              </label>
            </div>

            <div class="coord-table-wrap">
              <table class="data-table coord-table">
                <thead>
                  <tr>
                    <th>名称</th>
                    <th class="col-live">实时</th>
                    <th class="col-write">写入</th>
                    <th class="col-default">默认</th>
                    <th class="col-actions" />
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="(coord, index) in filteredCoords"
                    :key="`${coord.id}-${index}`"
                    :class="{ 'is-selected': selectedGroup === groupOf(coord.name) }"
                  >
                    <td class="coord-name" @click="toggleGroup(groupOf(coord.name))">
                      <b>{{ coord.name }}</b>
                      <small>ID {{ coord.id }}</small>
                    </td>
                    <td class="coord-live">
                      <b>{{ liveText(coord) }}</b>
                      <i v-if="liveDelta(coord)">{{ liveDelta(coord) }}</i>
                    </td>
                    <td>
                      <input
                        v-model="drafts[coord.id]"
                        :class="{ 'is-dirty': (drafts[coord.id] ?? '') !== coord.realPosition }"
                        inputmode="numeric"
                      />
                    </td>
                    <td
                      class="coord-default"
                      :class="{ 'is-diff': coord.realPosition !== coord.defaultPosition }"
                    >
                      {{ coord.defaultPosition }}
                    </td>
                    <td class="coord-actions">
                      <button
                        v-if="axisIndexForName(coord.name) >= 0"
                        type="button"
                        title="把该轴当前坐标填入写入值"
                        @click="useCurrent(coord)"
                      >
                        取当前
                      </button>
                      <button type="button" @click="writeCoord(coord)">写入</button>
                      <button type="button" title="恢复默认" @click="resetDraft(coord)">↺</button>
                    </td>
                  </tr>
                  <tr v-if="!filteredCoords.length">
                    <td colspan="5" class="coord-empty">没有匹配的坐标点位</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <p class="micro-note">
              实时列直接取轴坐标接口（实机模式轮询刷新），写入列才是保存到该点位的初始坐标；点名称可在 3D 中高亮对应点位。
            </p>
          </div>
        </div>
      </div>
        </section>

        <section class="card log-card">
          <div class="log-head">
            <span>请求日志</span>
            <span class="log-head__tools">
              <span class="log-head__count">{{ logs.length }}</span>
              <button class="log-clear" type="button" @click="clearLogs">清空</button>
              <button
                class="log-toggle"
                type="button"
                :class="{ 'is-collapsed': logCollapsed }"
                title="展开 / 收起日志"
                :aria-label="`${logCollapsed ? '展开' : '收起'}日志（${logs.length} 条）`"
                aria-controls="debug-operation-log"
                :aria-expanded="!logCollapsed"
                @click="toggleLog"
              >
                <AppIcon name="chevronRight" :size="14" />
              </button>
            </span>
          </div>
          <Transition name="log-slide">
            <div v-show="!logCollapsed" id="debug-operation-log" class="log-list">
              <p v-if="!logs.length" class="log-empty">暂无操作记录</p>
              <div v-for="log in logs" :key="log.id" class="log-row" :class="`log-row--${log.type}`">
                <time>{{ log.time }}</time>
                <div>
                  <b>{{ log.title }}</b>
                  <small v-if="log.detail">{{ log.detail }}</small>
                </div>
              </div>
            </div>
          </Transition>
        </section>
    </aside>

    <AppConfirm
      :open="pendingCommand !== null"
      :title="pendingCommand?.label ?? '下发单步指令'"
      :message="`将提交 ${pendingCommand?.cmd ?? ''} 到 /api/stepDebug（data 为 {}）。`"
      :detail="pendingDetail"
      confirm-text="确认下发"
      danger
      :busy="busy"
      @update:open="(value: boolean) => !value && closePending()"
      @confirm="confirmPending"
    />
  </div>
</template>

<style scoped>
.arm-console {
  --ink: var(--text);
  --ink-2: var(--text-2);
  --ink-3: var(--text-3);
  --line: var(--border);
  --line-2: var(--border-strong);
  --accent: var(--primary);
  --accent-2: #52a0ff;
  --warn: var(--warning);
  --danger: var(--danger);
  --ok: var(--success);
  --mono: 'JetBrains Mono', 'SF Mono', Consolas, ui-monospace, monospace;
  --font-xs: 12px;
  --font-sm: 13px;
  --font-md: 14px;
  --font-lg: 15px;
  --font-title: 20px;
  --glass: rgba(255, 255, 255, 0.84);

  display: grid;
  grid-template-columns: minmax(0, 1fr) 560px;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background:
    radial-gradient(900px 620px at 92% -10%, rgba(146, 197, 255, 0.45), transparent 70%),
    linear-gradient(160deg, #e6f0ff, #f6faff 50%, #dfeeff);
  color: var(--ink);
}

/* 分段控件：模拟 / 实机、实时轴坐标 / 坐标调整 */
.seg {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: var(--surface-3);
}

.seg button {
  padding: 5px 14px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink-3);
  font-size: var(--font-sm);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: 0.16s ease;
}

.seg button:hover {
  color: var(--ink);
}

.seg button.is-on {
  background: #fff;
  color: var(--primary);
  box-shadow: 0 2px 6px rgba(42, 107, 255, 0.16);
}

.seg--sm button {
  padding: 5px 12px;
  font-size: var(--font-xs);
}

.mode-pill {
  padding: 3px 11px;
  border-radius: 999px;
  background: var(--success-weak);
  color: var(--success);
  font-size: var(--font-xs);
  font-weight: 700;
}

.mode-pill.is-live {
  background: var(--warning-weak);
  color: var(--warning);
}

.card {
  padding: 16px 18px;
  margin-bottom: 16px;
  border: 1px solid rgba(255, 255, 255, 0.92);
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.82);
  box-shadow: 0 10px 30px rgba(31, 107, 255, 0.09);
  backdrop-filter: blur(12px);
}

.hint {
  margin: 10px 0 0;
  color: var(--ink-3);
  font-size: var(--font-xs);
  line-height: 1.6;
}

/* ---------------- 3D 舞台（铺满左栏） ---------------- */
.stage-wrap {
  position: relative;
  min-width: 0;
  height: 100%;
  overflow: hidden;
  background:
    radial-gradient(ellipse at 50% 20%, rgba(255, 255, 255, 0.96) 0%, rgba(255, 255, 255, 0) 52%),
    radial-gradient(circle at 50% 48%, #f5faff 0%, #e7f2ff 48%, #d9eafd 100%);
}

.stage-wrap::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(
    180deg,
    rgba(255, 255, 255, 0.32),
    rgba(255, 255, 255, 0) 24%,
    rgba(255, 255, 255, 0) 68%,
    rgba(150, 190, 240, 0.22)
  );
}

.stage-top {
  position: absolute;
  top: 16px;
  left: 16px;
  right: 16px;
  z-index: 4;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  pointer-events: none;
}

.stage-top > * {
  pointer-events: auto;
}

.stage-mode {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px;
  border: 1px solid rgba(255, 255, 255, 0.9);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.72);
  box-shadow: 0 8px 22px rgba(30, 80, 170, 0.1);
  backdrop-filter: blur(12px);
}

.stage-mode .seg {
  background: transparent;
}

.stage-busy {
  position: absolute;
  top: 74px;
  left: 16px;
  z-index: 4;
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(255, 246, 230, 0.9);
  color: var(--warning);
  font-size: var(--font-xs);
  font-weight: 700;
  box-shadow: 0 6px 16px rgba(30, 80, 170, 0.1);
  backdrop-filter: blur(8px);
}

.stage-bottom {
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: 16px;
  z-index: 4;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  pointer-events: none;
}

.stage-bottom > * {
  pointer-events: auto;
}

/* 悬浮在 3D 上的状态胶囊：半透明白底，不遮挡画面 */
.stage-bottom .status-chip,
.stage-bottom .chip {
  border-color: rgba(255, 255, 255, 0.92);
  background: rgba(255, 255, 255, 0.78);
  box-shadow: 0 6px 16px rgba(30, 80, 170, 0.08);
  backdrop-filter: blur(10px);
}

.stage-bottom .chip.is-on {
  border-color: rgba(31, 107, 255, 0.28);
  background: rgba(233, 243, 255, 0.9);
}

.stage__views {
  display: flex;
  gap: 4px;
  padding: 4px;
  border: 1px solid rgba(255, 255, 255, 0.9);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.72);
  box-shadow: 0 8px 22px rgba(30, 80, 170, 0.1);
  backdrop-filter: blur(12px);
}

.stage__views button {
  padding: 5px 12px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--ink-2);
  font-size: var(--font-sm);
  font-weight: 600;
  cursor: pointer;
  transition: 0.16s ease;
}

.stage__views button:hover {
  color: var(--primary);
  background: rgba(255, 255, 255, 0.85);
}

.stage__views button.is-active {
  color: #fff;
  background: var(--primary);
  box-shadow: 0 8px 18px -8px rgba(31, 107, 255, 0.7);
}

.scene-status {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.scene-status .icon-button {
  width: 28px;
  height: 28px;
  border-color: rgba(255, 255, 255, 0.9);
  background: rgba(255, 255, 255, 0.78);
  backdrop-filter: blur(10px);
}

/* ---------------- 右栏：调试 + 日志 ---------------- */
.console {
  display: block;
  min-width: 0;
  min-height: 0;
  height: 100%;
  padding: 16px 18px 28px;
  overflow-y: auto;
  border-left: 1px solid rgba(255, 255, 255, 0.9);
  background: rgba(255, 255, 255, 0.42);
  scrollbar-width: thin;
}

.debug-card {
  padding: 12px 14px 16px;
}

.log-card {
  padding: 12px 16px 14px;
}

.icon-button {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  background: var(--surface);
  color: var(--ink-2);
  cursor: pointer;
  transition: 0.16s ease;
}

.icon-button:hover:not(:disabled) {
  color: var(--accent);
  border-color: var(--primary);
  background: var(--primary-weak);
}

.icon-button:disabled {
  opacity: 0.45;
  cursor: wait;
}

.status-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--ink-3);
  font-size: var(--font-xs);
  white-space: nowrap;
}

.status-chip i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent-2);
}

.status-chip b {
  color: var(--ink-2);
  font-weight: 600;
}

.status-chip.ok {
  color: var(--ok);
}

.status-chip.ok i {
  background: var(--ok);
}

.status-chip.danger {
  color: var(--danger);
}

.status-chip.danger i {
  background: var(--danger);
}

.console__tabs {
  display: flex;
  gap: 4px;
  padding: 4px;
  margin-bottom: 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-3);
}

.console__tabs button {
  flex: 1;
  padding: 8px 6px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ink-3);
  font-size: var(--font-md);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: 0.16s ease;
}

.console__tabs button:hover {
  color: var(--ink);
}

.console__tabs button.is-active {
  background: #fff;
  color: var(--primary);
  box-shadow: 0 2px 8px rgba(42, 107, 255, 0.16);
}

.console__body {
  min-height: 0;
}

.log-list::-webkit-scrollbar {
  width: 6px;
}

.log-list::-webkit-scrollbar-thumb {
  border-radius: 99px;
  background: var(--border-strong);
}

.pane {
  padding: 0;
}

.pane-tools .micro-note {
  margin-left: auto;
}

.coord-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.hint-strip {
  margin-bottom: 13px;
  padding: 10px 12px;
  border: 1px solid rgba(31, 107, 255, 0.13);
  border-radius: 11px;
  background: var(--primary-weak);
  color: var(--ink-2);
  font-size: var(--font-sm);
  line-height: 1.55;
}

.hint-strip b {
  margin-right: 8px;
  color: var(--accent);
  font-family: var(--mono);
  font-size: var(--font-sm);
  font-weight: 700;
}

/* ---- 单步 ---- */
.step-group {
  margin-bottom: 15px;
}

.group-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin: 0 2px 9px;
}

.group-head span {
  color: var(--ink);
  font-size: var(--font-md);
  font-weight: 700;
}

.group-head small {
  color: var(--ink-3);
  font-size: var(--font-xs);
}

.step-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.step-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 62px;
  padding: 9px 10px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  transition: 0.16s ease;
}

.step-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  border-color: rgba(31, 107, 255, 0.32);
  background: var(--surface-2);
  box-shadow: 0 8px 18px -14px rgba(31, 107, 255, 0.7);
}

.step-btn:disabled {
  opacity: 0.55;
  cursor: wait;
}

.step-btn.is-blocked {
  border-style: dashed;
  opacity: 0.62;
}

.step-btn.is-busy {
  border-color: var(--primary);
  background: var(--primary-weak);
  opacity: 1;
}

.step-icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  flex: 0 0 32px;
  border: 1px solid rgba(31, 107, 255, 0.16);
  border-radius: 10px;
  background: var(--primary-weak);
  color: var(--accent);
  font-family: var(--mono);
  font-size: var(--font-xs);
  font-weight: 700;
}

.step-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.step-copy b,
.step-copy small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.step-copy b {
  font-size: var(--font-md);
  font-weight: 600;
}

.step-copy small {
  margin-top: 3px;
  color: var(--ink-3);
  font-family: var(--mono);
  font-size: var(--font-xs);
}

.micro-note {
  color: var(--ink-3);
  font-size: var(--font-xs);
  line-height: 1.6;
}

/* ---- 点动 ---- */
.jog-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.jog-toolbar label {
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--ink-2);
  font-size: var(--font-sm);
  white-space: nowrap;
}

.jog-toolbar select {
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  outline: 0;
  background: var(--surface);
  color: var(--ink);
  font-size: var(--font-sm);
}

.jog-speed {
  flex: 1;
}

.jog-speed input {
  flex: 1;
  min-width: 0;
  accent-color: var(--accent);
}

.jog-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.jog-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 112px) minmax(0, 1fr) 56px minmax(0, 1fr);
  align-items: center;
  gap: 7px;
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface-2);
}

.jog-index {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 1px solid rgba(31, 107, 255, 0.16);
  border-radius: 7px;
  background: var(--surface);
  color: var(--primary);
  font-family: var(--mono);
  font-size: var(--font-xs);
  font-weight: 600;
}

.jog-name {
  min-width: 0;
}

.jog-name b {
  display: block;
  overflow: hidden;
  color: var(--ink);
  font-size: var(--font-sm);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.jog-name small {
  display: block;
  overflow: hidden;
  margin-top: 2px;
  color: var(--ink-3);
  font-size: var(--font-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.jog-btn {
  height: 36px;
  padding: 0 5px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink-2);
  font-size: var(--font-xs);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  transition: 0.12s ease;
}

.jog-btn:hover:not(:disabled) {
  color: var(--primary);
  border-color: var(--primary);
  background: var(--primary-weak);
}

.jog-btn:disabled {
  opacity: 0.4;
  cursor: wait;
}

.jog-btn.is-pressed {
  color: #fff;
  border-color: var(--primary);
  background: var(--primary);
  box-shadow: 0 8px 18px -10px rgba(31, 107, 255, 0.8);
}

.jog-value {
  color: var(--primary);
  font-family: var(--mono);
  font-size: var(--font-sm);
  font-weight: 700;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.stop-button {
  width: 100%;
  height: 40px;
  margin-top: 12px;
  padding: 0 14px;
  border: 1px solid rgba(238, 77, 92, 0.28);
  border-radius: 10px;
  background: var(--danger-weak);
  color: var(--danger);
  font-size: var(--font-md);
  font-weight: 700;
  cursor: pointer;
  transition: 0.16s ease;
}

.stop-button:hover:not(:disabled) {
  border-color: rgba(238, 77, 92, 0.45);
  background: color-mix(in srgb, var(--danger) 12%, var(--surface));
}

.stop-button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.stop-button span {
  float: right;
  padding: 1px 6px;
  border: 1px solid rgba(238, 77, 92, 0.24);
  border-radius: 6px;
  color: rgba(238, 77, 92, 0.72);
  font-family: var(--mono);
  font-size: var(--font-xs);
}

/* ---- 通用表格 ---- */
.pane-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 9px;
  margin-bottom: 11px;
}

.tiny-button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 11px;
  border: 1px solid rgba(31, 107, 255, 0.24);
  border-radius: 8px;
  background: var(--primary-weak);
  color: var(--primary);
  font-size: var(--font-sm);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.tiny-button:hover:not(:disabled) {
  border-color: var(--primary);
}

.tiny-button:disabled {
  opacity: 0.45;
  cursor: wait;
}

.auto-poll {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  margin-left: auto;
  color: var(--ink-3);
  font-size: var(--font-xs);
  white-space: nowrap;
}

.auto-poll input {
  accent-color: var(--accent);
}

.data-table {
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-size: var(--font-sm);
}

.data-table th,
.data-table td {
  padding: 7px 6px;
  border-bottom: 1px solid var(--border);
  text-align: left;
}

.data-table th {
  color: var(--ink-3);
  font-weight: 600;
  white-space: nowrap;
}

.data-table td {
  color: var(--ink-2);
}

.data-table td b {
  color: var(--ink);
  font-family: var(--mono);
  font-weight: 600;
}

.data-table .col-live {
  width: 64px;
}

.data-table .col-write {
  width: 76px;
}

.data-table .col-default {
  width: 52px;
}

.data-table .col-actions {
  width: 126px;
}

.coord-live {
  white-space: nowrap;
}

.coord-live b {
  color: var(--ink);
  font-family: var(--mono);
  font-size: var(--font-sm);
  font-weight: 700;
}

.coord-live i {
  margin-left: 4px;
  color: var(--warn);
  font-family: var(--mono);
  font-size: 10px;
  font-style: normal;
  font-weight: 600;
}

.coord-name {
  cursor: pointer;
  line-height: 1.35;
  word-break: break-all;
}

.coord-name b {
  display: block;
  color: var(--ink-2);
  font-size: var(--font-sm);
  font-weight: 600;
}

.coord-name small {
  display: block;
  color: var(--text-4);
  font-family: var(--mono);
  font-size: var(--font-xs);
}

.coord-name:hover {
  color: var(--accent);
}

.data-table tr.is-selected td {
  background: rgba(245, 158, 11, 0.08);
}

.data-table tr.is-selected .coord-name {
  color: var(--warn);
}

.data-table input {
  width: 100%;
  min-width: 0;
  height: 30px;
  padding: 0 7px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  outline: 0;
  background: var(--surface);
  color: var(--ink);
  font-family: var(--mono);
  font-size: var(--font-sm);
}

.data-table input:focus {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px rgba(31, 107, 255, 0.12);
}

.data-table input.is-dirty {
  border-color: rgba(212, 136, 13, 0.6);
  color: var(--warn);
}

.coord-default {
  color: var(--ink-3);
  font-family: var(--mono);
}

.coord-default.is-diff {
  color: var(--warn);
  font-weight: 700;
}

.coord-actions {
  padding-right: 0;
  text-align: right;
  white-space: nowrap;
}

.coord-actions button {
  height: 28px;
  margin-left: 3px;
  padding: 0 6px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  color: var(--ink-2);
  font-size: var(--font-xs);
  cursor: pointer;
}

.coord-actions button:hover {
  color: var(--accent);
  border-color: var(--primary);
  background: var(--primary-weak);
}

/* ---- 坐标卡：实时轴坐标 ---- */
.axis-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(148px, 1fr));
  gap: 8px;
}

.axis-card {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 11px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: #fff;
}

.axis-card__n {
  color: var(--text-4);
  font-size: 11px;
  letter-spacing: 0.04em;
}

.axis-card__name {
  overflow: hidden;
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.axis-card__value {
  color: var(--primary);
  font-family: var(--mono);
  font-size: 22px;
  font-weight: 700;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.axis-card__row {
  display: flex;
  justify-content: space-between;
  color: var(--text-4);
  font-family: var(--mono);
  font-size: 11px;
}

.axis-card__row i {
  color: var(--ink-3);
  font-style: normal;
}

.axis-card__row em {
  font-style: normal;
}

.axis-card__bar {
  display: block;
  height: 5px;
  margin-top: 4px;
  overflow: hidden;
  border-radius: 99px;
  background: var(--surface-3);
}

.axis-card__bar i {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: linear-gradient(90deg, #52a0ff, var(--primary));
  transition: width 0.3s ease;
}

/* ---- 坐标卡：坐标调整 ---- */
.coord-search {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--border-strong);
  border-radius: 9px;
  background: var(--surface);
  color: var(--ink-3);
}

.coord-search input {
  width: 150px;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
  font-size: var(--font-sm);
}

.coord-search input::placeholder {
  color: var(--text-4);
}

.coord-table-wrap {
  max-height: 420px;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface);
}

.coord-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--surface-2);
}

.coord-table td {
  background: var(--surface);
}

.coord-empty {
  padding: 18px 0;
  color: var(--ink-3);
  text-align: center;
}

/* ---- 功能调试 ---- */
.feature-status {
  margin-bottom: 12px;
}

.feature-card {
  padding: 12px 14px;
  margin-bottom: 10px;
  border: 1px solid var(--border);
  border-radius: 14px;
  background: var(--surface-2);
}

.feature-card__hd {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.feature-card__title b {
  display: block;
  color: var(--ink);
  font-size: var(--font-md);
  font-weight: 700;
}

.feature-card__title small {
  display: block;
  margin-top: 3px;
  color: var(--ink-3);
  font-size: var(--font-xs);
}

.feature-state {
  padding: 3px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--ink-3);
  font-size: var(--font-xs);
  font-weight: 600;
  white-space: nowrap;
}

.feature-state.is-on {
  border-color: rgba(31, 107, 255, 0.26);
  background: var(--primary-weak);
  color: var(--primary);
}

.feature-metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 10px 0;
}

.feature-metrics span {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  padding: 3px 9px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-2);
  color: var(--ink-3);
  font-size: var(--font-xs);
}

.feature-metrics b {
  color: var(--ink);
  font-family: var(--mono);
  font-size: var(--font-sm);
  font-weight: 700;
}

.feature-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.feature-btn {
  display: flex;
  flex: 1;
  min-width: 132px;
  flex-direction: column;
  gap: 2px;
  padding: 7px 11px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  transition: 0.16s ease;
}

.feature-btn span {
  font-size: var(--font-sm);
  font-weight: 600;
}

.feature-btn small {
  color: var(--ink-3);
  font-family: var(--mono);
  font-size: 10.5px;
}

.feature-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  border-color: rgba(31, 107, 255, 0.34);
  background: var(--surface-2);
}

.feature-btn:disabled {
  opacity: 0.55;
  cursor: wait;
}

.feature-btn.is-blocked {
  border-style: dashed;
  opacity: 0.62;
}

.feature-btn.is-busy {
  border-color: var(--primary);
  background: var(--primary-weak);
  opacity: 1;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.chip {
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-2);
  color: var(--ink-3);
  font-size: var(--font-xs);
}

.chip.is-on {
  border-color: rgba(31, 107, 255, 0.26);
  background: var(--primary-weak);
  color: var(--primary);
  font-weight: 600;
}

/* ---- 请求日志 ---- */
.log-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 10px;
  color: var(--ink);
  font-size: var(--font-sm);
  font-weight: 700;
}

.log-head__tools {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.log-head__count {
  min-width: 20px;
  color: var(--ink-3);
  font-family: var(--mono);
  font-size: var(--font-xs);
  text-align: center;
}

.log-clear {
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink-2);
  font-size: var(--font-xs);
  cursor: pointer;
  transition: 0.16s ease;
}

.log-clear:hover {
  color: var(--primary);
  border-color: var(--primary);
  background: var(--primary-weak);
}

.log-toggle {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: 1px solid var(--border-strong);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink-2);
  cursor: pointer;
  transition: 0.16s ease;
}

.log-toggle:hover {
  color: var(--accent);
  border-color: var(--primary);
  background: var(--primary-weak);
}

.log-toggle.is-collapsed svg {
  transform: rotate(-90deg);
}

.log-slide-enter-active,
.log-slide-leave-active {
  transition: max-height 0.24s ease, opacity 0.2s ease;
  overflow: hidden;
}

.log-slide-enter-from,
.log-slide-leave-to {
  max-height: 0;
  opacity: 0;
}

.log-slide-enter-to,
.log-slide-leave-from {
  max-height: 280px;
  opacity: 1;
}

.log-list {
  max-height: 280px;
  overflow-y: auto;
  scrollbar-width: thin;
}

.log-empty {
  padding: 12px 0;
  color: var(--ink-3);
  font-size: var(--font-xs);
}

.log-row {
  display: grid;
  grid-template-columns: 68px minmax(0, 1fr);
  gap: 8px;
  padding: 4px 0;
  border-bottom: 1px solid var(--border);
  font-size: var(--font-xs);
  line-height: 1.4;
}

.log-row time {
  color: var(--text-4);
  font-family: var(--mono);
  font-size: var(--font-xs);
}

.log-row b {
  display: block;
  color: var(--ink-2);
  font-weight: 600;
}

.log-row small {
  display: block;
  overflow: hidden;
  margin-top: 2px;
  color: var(--text-4);
  font-family: var(--mono);
  font-size: var(--font-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-row--success b {
  color: var(--ok);
}

.log-row--request b {
  color: var(--accent-2);
}

.log-row--error b {
  color: var(--danger);
}

:deep(.spin) {
  animation: arm-spin 0.9s linear infinite;
}

@keyframes arm-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 1280px) {
  .arm-console {
    grid-template-columns: minmax(0, 1fr) 500px;
  }

  .jog-row {
    grid-template-columns: 24px minmax(0, 100px) minmax(0, 1fr) 52px minmax(0, 1fr);
  }
}

@media (max-width: 1100px) {
  .arm-console {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(300px, 46vh) minmax(0, 1fr);
  }

  .stage-bottom {
    left: 12px;
    right: 12px;
    bottom: 12px;
  }

  .stage-top {
    top: 12px;
    left: 12px;
    right: 12px;
  }

  .console {
    padding: 14px 14px 24px;
  }
}

@media (max-width: 720px) {
  .card {
    padding: 14px;
    border-radius: 16px;
  }

  .step-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .coord-search input {
    width: 100px;
  }

  .stage-mode {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
