<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import AppConfirm from '@/components/AppConfirm.vue'
import AppIcon from '@/components/AppIcon.vue'
import ArmScene from '@/components/arm/ArmScene.vue'
import {
  fetchAxisPositions,
  fetchInitialPositions,
  jobDebug,
  saveInitialPosition,
  sendFunctionCommand,
  stepDebug,
} from '@/api/endpoints'
import type { InitialPositionItem } from '@/api/types'
import { ARM_AXIS_META, ARM_POSES, useArmRobot } from '@/composables/armRobot'
import {
  ARM_DANGER_COMMANDS,
  ARM_FUNC_GROUPS,
  ARM_SEQUENCES,
  ARM_STEP_GROUPS,
  type ArmDebugCommand,
  type ArmDebugSequence,
} from '@/data/armDebugCommands'
import { useToast } from '@/composables/toast'

type TabKey = 'step' | 'jog' | 'func' | 'coord' | 'log'
type CoordTab = 'axes' | 'init'
type SceneView = 'front' | 'top' | 'side' | 'iso'
type ConsoleMode = 'sim' | 'live'
type CommandKind = 'step' | 'func'

interface LogItem {
  id: number
  time: string
  method: string
  path: string
  request?: unknown
  response: unknown
  ok: boolean
  ms: number
}

type PadCell =
  | { kind: 'btn'; num: number; dir: number; text: string; key: string; tag: string; z?: boolean }
  | { kind: 'center' }
  | { kind: 'empty' }

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'step', label: '单步调试' },
  { key: 'jog', label: '点动调试' },
  { key: 'func', label: '功能调试' },
  { key: 'coord', label: '坐标' },
  { key: 'log', label: '日志' },
]

const VIEWS: Array<{ key: SceneView; label: string }> = [
  { key: 'front', label: '正面' },
  { key: 'top', label: '俯视' },
  { key: 'side', label: '侧视' },
  { key: 'iso', label: '斜视' },
]

/** 手柄布局：轴 0~2，中间是状态位 */
const PAD_CELLS: PadCell[] = [
  { kind: 'btn', num: 2, dir: 1, text: 'Z+ 上移', key: 'E', tag: 'num:2, dir:1', z: true },
  { kind: 'btn', num: 1, dir: 1, text: '▲ Y+ 前移', key: 'W', tag: 'num:1, dir:1' },
  { kind: 'btn', num: 2, dir: -1, text: 'Z- 下移', key: 'Q', tag: 'num:2, dir:-1', z: true },
  { kind: 'btn', num: 0, dir: -1, text: '◀ X- 左移', key: 'A', tag: 'num:0, dir:-1' },
  { kind: 'center' },
  { kind: 'btn', num: 0, dir: 1, text: 'X+ 右移 ▶', key: 'D', tag: 'num:0, dir:1' },
  { kind: 'empty' },
  { kind: 'btn', num: 1, dir: -1, text: '▼ Y- 后移', key: 'S', tag: 'num:1, dir:-1' },
  { kind: 'empty' },
]

const KEY_MAP: Record<string, [number, number]> = {
  KeyW: [1, 1],
  KeyS: [1, -1],
  KeyA: [0, -1],
  KeyD: [0, 1],
  KeyQ: [2, -1],
  KeyE: [2, 1],
  KeyR: [3, 1],
  KeyF: [3, -1],
}

const toast = useToast()

const {
  axes,
  jaw,
  slots,
  uavBattery,
  carrying,
  uavOn,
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
  applyAxisPositions,
  setCoordValue,
  jogStart: startSimJog,
  jogStop: stopSimJog,
  jogStopAll: stopSimJogAll,
  preconditionError,
  runCommand,
  reset: resetSim,
} = useArmRobot()

const tab = ref<TabKey>('step')
const mode = ref<ConsoleMode>('sim')
const sceneView = ref<SceneView>('front')
const coordTab = ref<CoordTab>('axes')
const sceneRef = ref<InstanceType<typeof ArmScene> | null>(null)

const lockMode = ref(false)
const autoRefresh = ref(true)
const customStep = ref('')
const customFunc = ref('')

const busy = ref(false)
const busyCmd = ref('')
const seqRunning = ref(false)
const pending = ref<{ kind: CommandKind; command: ArmDebugCommand } | null>(null)
const feedback = ref<Record<string, 'ok' | 'err'>>({})

const logs = ref<LogItem[]>([])
const logErrOnly = ref(false)
const logBadge = ref(0)

const jogging = reactive<Record<number, number>>({})
const lastJogDir = reactive<Record<number, number>>({})

const axisPrev = ref<number[] | null>(null)
const loadingAxis = ref(false)
const lastAxisTime = ref('')

const initRows = ref<InitialPositionItem[]>([])
const initDrafts = reactive<Record<string, string>>({})
const initQuery = ref('')
const loadingInit = ref(false)

const modeText = computed(() => (mode.value === 'live' ? '实机接口' : '本地仿真'))
const viewLabel = computed(() => VIEWS.find((item) => item.key === sceneView.value)?.label ?? '正面')

const liftText = computed(() => {
  const value = axes.value[3]
  if (value >= 230) return '已升起'
  if (value <= 40) return '已降落'
  return '升降中'
})

const locationText = computed(() => {
  const [x, y] = axes.value
  const within = (pose: { x: number; y: number }) =>
    Math.hypot(x - pose.x, y - pose.y) <= 160
  if (within(ARM_POSES.home)) return 'HOME'
  if (within(ARM_POSES.zero)) return 'WORK ZERO'
  const slot = ARM_POSES.battery.findIndex((pose) => within(pose))
  if (slot >= 0) return `电池仓 ${slot + 1}`
  if (within(ARM_POSES.uav)) return 'M400 上方'
  return '工作区'
})

const statusChips = computed(() => [
  {
    label: '机械臂',
    value: `${locationText.value}${axes.value[2] < 250 ? ' · 下探' : ''}`,
  },
  { label: '夹爪', value: jaw.value > 0.5 ? '张开' : '闭合' },
  { label: '夹持电池', value: carrying.value ? '是' : '否' },
  { label: '停机坪', value: liftText.value },
  {
    label: '电池仓',
    value: slots.value.map((has, index) => `${index + 1}${has ? '●' : '○'}`).join(' '),
  },
  {
    label: 'M400',
    value: hasUav.value
      ? `${uavBattery.value ? '有电池' : '无电池'}${folded.value ? ' · 已收桨' : ''}`
      : '不在',
  },
])

const deviceChips = computed(() => [
  { label: '压缩机', value: ac.value ? '开' : '关' },
  { label: '遥控器', value: rc.value ? '开' : '关' },
  { label: '起落架', value: gear.value },
  { label: '推流', value: live.value ? '开' : '关' },
  { label: '无人机电源', value: uavOn.value ? '开（旋翼转动）' : '关' },
  { label: '灯光', value: light.value ? '开' : '关' },
  { label: '指尖', value: jaw.value > 0.5 ? '张开' : '闭合' },
])

const jogActives = computed(() =>
  Object.entries(jogging).map(([num, dir]) => {
    const meta = ARM_AXIS_META[Number(num)]
    return `${meta.name} ${dir > 0 ? meta.pos : meta.neg}`
  }),
)

const jogStep = computed<number>({
  get: () => Math.round(jogScale.value * 100) / 10,
  set: (value: number) => {
    jogScale.value = Math.min(1, Math.max(0.1, value / 10))
  },
})

const filteredInit = computed(() => {
  const query = initQuery.value.trim().toLowerCase()
  if (!query) return initRows.value
  return initRows.value.filter(
    (row) => row.name.toLowerCase().includes(query) || String(row.id).includes(query),
  )
})

const filteredLogs = computed(() =>
  logErrOnly.value ? logs.value.filter((item) => !item.ok) : logs.value,
)

/* ---------------- 请求日志 ---------------- */

function pushLog(entry: Omit<LogItem, 'id' | 'time'>): void {
  logs.value.unshift({
    ...entry,
    id: (logs.value[0]?.id ?? 0) + 1,
    time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
  })
  if (logs.value.length > 200) logs.value.pop()
  if (!entry.ok && tab.value !== 'log') logBadge.value = Math.min(99, logBadge.value + 1)
}

function clearLogs(): void {
  logs.value = []
  logBadge.value = 0
}

function formatJson(value: unknown): string {
  if (value === undefined) return '—'
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

async function runRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  request: unknown,
  task: () => Promise<T>,
  silent = false,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const started = performance.now()
  try {
    const data = await task()
    if (!silent) {
      pushLog({
        method,
        path,
        request,
        response: data ?? { ok: true },
        ok: true,
        ms: Math.round(performance.now() - started),
      })
    }
    return { ok: true, data }
  } catch (error) {
    const message = error instanceof Error ? error.message : '请求失败'
    if (!silent) {
      pushLog({
        method,
        path,
        request,
        response: { error: message },
        ok: false,
        ms: Math.round(performance.now() - started),
      })
    }
    return { ok: false, error: message }
  }
}

/* ---------------- 模式切换 ---------------- */

function stopJogPoll(): void {
  if (jogPollTimer) window.clearInterval(jogPollTimer)
  jogPollTimer = 0
}

async function switchMode(next: ConsoleMode): Promise<void> {
  if (mode.value === next) return
  if (busy.value || seqRunning.value || Object.keys(jogging).length) {
    toast.warning('动作执行中，暂不能切换数据源')
    return
  }
  mode.value = next
  stopJogPoll()
  if (next === 'live') {
    await Promise.all([refreshAxis(), loadInitial()])
    toast.info('已切换到实机接口', '坐标与 3D 由 /api/getAxisPosition 驱动')
  } else {
    resetSim()
    syncInitRows()
    axisPrev.value = null
    lastAxisTime.value = ''
    toast.info('已切换到本地仿真', '使用本地动画，不访问设备')
  }
}

/* ---------------- 坐标 ---------------- */

function snapshotAxes(): void {
  axisPrev.value = axes.value.slice(0, 8).map((value) => Math.round(value))
}

async function refreshAxis(silent = false): Promise<boolean> {
  if (mode.value === 'sim') {
    snapshotAxes()
    lastAxisTime.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
    if (!silent) {
      pushLog({
        method: 'GET',
        path: '/api/getAxisPosition',
        response: {
          code: 1,
          msg: 'success（仿真）',
          data: axes.value.map((value, num) => ({ num, position: String(Math.round(value)) })),
        },
        ok: true,
        ms: 0,
      })
    }
    return true
  }

  loadingAxis.value = true
  const result = await runRequest(
    'GET',
    '/api/getAxisPosition',
    undefined,
    () => fetchAxisPositions(),
    silent,
  )
  loadingAxis.value = false
  if (!result.ok) {
    if (!silent) toast.error('获取轴坐标失败', result.error)
    return false
  }
  if (!result.data.length) {
    if (!silent) toast.warning('接口未返回轴坐标')
    return false
  }
  snapshotAxes()
  applyAxisPositions(result.data)
  lastAxisTime.value = new Date().toLocaleTimeString('zh-CN', { hour12: false })
  if (!silent) toast.success('轴坐标已刷新', `共 ${result.data.length} 个轴`)
  return true
}

function axisDelta(num: number): number | null {
  const prev = axisPrev.value
  if (!prev) return null
  return Math.round(axes.value[num]) - prev[num]
}

function deltaText(num: number): string {
  const delta = axisDelta(num)
  if (delta === null) return '—'
  if (delta > 0) return `▲ +${delta}`
  if (delta < 0) return `▼ ${delta}`
  return '＝ 0'
}

function deltaTone(num: number): string {
  const delta = axisDelta(num)
  if (delta === null) return ''
  if (delta > 0) return 'up'
  if (delta < 0) return 'down'
  return ''
}

function axisPercent(num: number): number {
  const meta = ARM_AXIS_META[num]
  const ratio = ((axes.value[num] - meta.min) / (meta.max - meta.min)) * 100
  return Math.max(0, Math.min(100, Math.round(ratio)))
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

function syncInitRows(): void {
  initRows.value = coords.value.map((item) => ({ ...item }))
  syncDrafts()
}

function syncDrafts(): void {
  for (const key of Object.keys(initDrafts)) delete initDrafts[key]
  for (const row of initRows.value) initDrafts[row.id] = ''
}

async function loadInitial(silent = false): Promise<void> {
  if (mode.value === 'sim') {
    syncInitRows()
    if (!silent) {
      pushLog({
        method: 'GET',
        path: '/api/getInitialPosition',
        response: { code: 1, msg: 'success（仿真）', data: initRows.value },
        ok: true,
        ms: 0,
      })
      toast.info('已载入仿真初始坐标', `共 ${initRows.value.length} 项`)
    }
    return
  }

  loadingInit.value = true
  const result = await runRequest(
    'GET',
    '/api/getInitialPosition',
    undefined,
    () => fetchInitialPositions(),
    silent,
  )
  loadingInit.value = false
  if (!result.ok) {
    if (!silent) toast.error('读取初始坐标失败', result.error)
    return
  }
  initRows.value = result.data
  syncDrafts()
  if (!silent) {
    if (!result.data.length) toast.warning('接口未返回初始坐标')
    else toast.success('初始坐标已读取', `共 ${result.data.length} 项`)
  }
}

function liveText(coord: InitialPositionItem): string {
  const index = axisIndexForName(coord.name)
  if (index < 0) return '—'
  return String(Math.round(axes.value[index]))
}

function defaultIsDifferent(coord: InitialPositionItem): boolean {
  return coord.realPosition !== coord.defaultPosition
}

function draftIsDirty(coord: InitialPositionItem): boolean {
  const draft = initDrafts[coord.id] ?? ''
  return draft !== '' && draft !== coord.realPosition
}

function useCurrent(coord: InitialPositionItem): void {
  const live = liveText(coord)
  if (live === '—') return
  initDrafts[coord.id] = live
}

function resetDraft(coord: InitialPositionItem): void {
  initDrafts[coord.id] = coord.defaultPosition
}

async function writeCoord(coord: InitialPositionItem): Promise<void> {
  const value = (initDrafts[coord.id] ?? '').trim()
  if (!value || !Number.isFinite(Number(value))) {
    toast.warning('请输入有效坐标')
    return
  }
  if (mode.value === 'sim') {
    const row = initRows.value.find((item) => item.id === coord.id)
    if (row) row.realPosition = value
    setCoordValue(coord.id, value)
    pushLog({
      method: 'POST',
      path: '/api/setInitialPosition',
      request: { realPosition: value, id: coord.id },
      response: { code: 1, msg: 'success（仿真）' },
      ok: true,
      ms: 0,
    })
    toast.success('已写入仿真坐标', `${coord.name} = ${value}`)
    return
  }
  busy.value = true
  const result = await runRequest(
    'POST',
    '/api/setInitialPosition',
    { realPosition: value, id: coord.id },
    () => saveInitialPosition(coord.id, value),
  )
  busy.value = false
  if (!result.ok) {
    toast.error('写入初始坐标失败', result.error)
    return
  }
  const row = initRows.value.find((item) => item.id === coord.id)
  if (row) row.realPosition = value
  toast.success('初始坐标已写入', `${coord.name} = ${value}`)
}

/* ---------------- 指令执行 ---------------- */

function markFeedback(cmd: string, ok: boolean): void {
  feedback.value[cmd] = ok ? 'ok' : 'err'
  window.setTimeout(() => {
    if (feedback.value[cmd]) delete feedback.value[cmd]
  }, 1800)
}

function cmdClass(cmd: string): Record<string, boolean> {
  return {
    'is-running': busy.value && busyCmd.value === cmd,
    'is-ok': feedback.value[cmd] === 'ok',
    'is-err': feedback.value[cmd] === 'err',
    'is-blocked': mode.value === 'sim' && Boolean(preconditionError(cmd)),
  }
}

async function executeCommand(
  kind: CommandKind,
  cmd: string,
  fromSequence = false,
): Promise<boolean> {
  if (!cmd) return false
  if (busy.value || (seqRunning.value && !fromSequence)) {
    toast.warning('有指令执行中，请稍候')
    return false
  }
  releaseJog()
  busy.value = true
  busyCmd.value = cmd
  const path = kind === 'step' ? '/api/stepDebug' : '/api/functionDebug'
  const body = { cmd, data: {} }
  const result =
    mode.value === 'sim'
      ? await runRequest('POST', path, body, async () => {
          await runCommand(cmd)
          return { code: 1, msg: 'success（仿真）' }
        })
      : kind === 'step'
        ? await runRequest('POST', path, body, () => stepDebug(body))
        : await runRequest('POST', path, body, () => sendFunctionCommand(body))
  busy.value = false
  busyCmd.value = ''
  markFeedback(cmd, result.ok)
  if (result.ok) {
    toast.success(`${cmd} 完成`)
    if (autoRefresh.value) await refreshAxis()
  } else {
    toast.error(`${cmd} 失败`, result.error)
  }
  return result.ok
}

function requestCommand(kind: CommandKind, command: ArmDebugCommand): void {
  if (busy.value || seqRunning.value) {
    toast.warning('有指令执行中，请稍候')
    return
  }
  if (ARM_DANGER_COMMANDS.has(command.cmd)) {
    pending.value = { kind, command }
    return
  }
  void executeCommand(kind, command.cmd)
}

function confirmPending(): void {
  const item = pending.value
  if (!item) return
  pending.value = null
  void executeCommand(item.kind, item.command.cmd)
}

function closePending(): void {
  pending.value = null
}

async function runSequence(seq: ArmDebugSequence): Promise<void> {
  if (busy.value || seqRunning.value) {
    toast.warning('有指令执行中，请稍候')
    return
  }
  seqRunning.value = true
  for (const cmd of seq.cmds) {
    const ok = await executeCommand('step', cmd, true)
    if (!ok) break
  }
  seqRunning.value = false
}

async function sendCustom(kind: CommandKind): Promise<void> {
  const value = (kind === 'step' ? customStep.value : customFunc.value).trim()
  if (!value) {
    toast.warning('请输入指令')
    return
  }
  const ok = await executeCommand(kind, value)
  if (!ok) return
  if (kind === 'step') customStep.value = ''
  else customFunc.value = ''
}

function onSceneLabelClick(cmd: string): void {
  if (busy.value || seqRunning.value) return
  tab.value = 'step'
  void executeCommand('step', cmd)
}

/* ---------------- 点动 ---------------- */

let jogPollTimer = 0
let jogChain: Promise<unknown> = Promise.resolve()

function queueJog(num: number, enable: boolean, direction: number): void {
  jogChain = jogChain.catch(() => undefined).then(async () => {
    await runRequest('POST', '/api/jobDebug', { num, enable, direction }, () =>
      jobDebug({ num, enable, direction }),
    )
  })
}

function startJogPoll(): void {
  if (jogPollTimer || mode.value !== 'live') return
  jogPollTimer = window.setInterval(() => {
    void refreshAxis(true)
  }, 400)
}

async function jogStart(num: number, direction: number): Promise<void> {
  if (busy.value || seqRunning.value) {
    toast.warning('单步指令执行中，无法点动')
    return
  }
  if (jogging[num] === direction) return
  if (jogging[num] !== undefined) jogStop(num)
  jogging[num] = direction
  lastJogDir[num] = direction
  if (mode.value === 'sim') {
    startSimJog(num, direction)
    return
  }
  queueJog(num, true, direction)
  startJogPoll()
}

function jogStop(num: number): void {
  const direction = jogging[num]
  if (direction === undefined) return
  delete jogging[num]
  if (mode.value === 'sim') {
    stopSimJog(num)
    return
  }
  queueJog(num, false, direction)
  if (!Object.keys(jogging).length) {
    stopJogPoll()
    void refreshAxis(true)
  }
}

function releaseJog(): void {
  for (const key of Object.keys(jogging)) jogStop(Number(key))
}

async function stopAllJog(): Promise<void> {
  const active = Object.keys(jogging).map(Number)
  for (const num of active) delete jogging[num]
  if (mode.value === 'sim') {
    stopSimJogAll()
    toast.info('已停止全部点动')
    return
  }
  stopJogPoll()
  for (const meta of ARM_AXIS_META) queueJog(meta.num, false, lastJogDir[meta.num] ?? 1)
  toast.success('已发送全部轴停止')
  await refreshAxis(true)
}

function onPadPointerDown(event: PointerEvent, num: number, direction: number): void {
  if (event.button !== 0) return
  event.preventDefault()
  if (lockMode.value) {
    if (jogging[num] === direction) jogStop(num)
    else void jogStart(num, direction)
    return
  }
  try {
    ;(event.currentTarget as HTMLElement | null)?.setPointerCapture(event.pointerId)
  } catch {
    /* 部分浏览器不支持，忽略 */
  }
  void jogStart(num, direction)
}

function onPadPointerUp(num: number): void {
  if (lockMode.value) return
  jogStop(num)
}

function auxKey(num: number, direction: number): string {
  if (num !== 3) return ''
  return direction > 0 ? 'R' : 'F'
}

/* ---------------- 键盘 / 窗口事件 ---------------- */

function isTyping(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null
  return Boolean(target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable))
}

function onKeyDown(event: KeyboardEvent): void {
  if (tab.value !== 'jog' || isTyping(event) || event.ctrlKey || event.metaKey || event.altKey) return
  if (event.code === 'Space') {
    event.preventDefault()
    if (!event.repeat) void stopAllJog()
    return
  }
  const mapped = KEY_MAP[event.code]
  if (!mapped) return
  event.preventDefault()
  if (event.repeat) return
  void jogStart(mapped[0], mapped[1])
}

function onKeyUp(event: KeyboardEvent): void {
  const mapped = KEY_MAP[event.code]
  if (!mapped || isTyping(event)) return
  jogStop(mapped[0])
}

function onGlobalPointerUp(): void {
  if (!lockMode.value) releaseJog()
}

function onWindowBlur(): void {
  if (!lockMode.value) releaseJog()
}

function onVisibilityChange(): void {
  if (document.hidden) releaseJog()
}

function switchView(view: SceneView): void {
  sceneView.value = view
  sceneRef.value?.setView(view)
}

/* ---------------- 生命周期 ---------------- */

watch(tab, (next, previous) => {
  if (previous === 'jog' && next !== 'jog') releaseJog()
  if (next === 'coord' && mode.value === 'live') void refreshAxis(true)
  if (next === 'log') logBadge.value = 0
})

watch(lockMode, (enabled) => {
  if (!enabled) releaseJog()
})

onMounted(() => {
  jogScale.value = 0.4
  syncInitRows()
  sceneRef.value?.setView('front')
  void refreshAxis(true)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('pointerup', onGlobalPointerUp)
  document.addEventListener('visibilitychange', onVisibilityChange)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onWindowBlur)
  window.removeEventListener('pointerup', onGlobalPointerUp)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  releaseJog()
  stopJogPoll()
})
</script>

<template>
  <div class="arm-console" :class="{ 'is-busy': busy && !seqRunning }">
    <section class="scene-col">
      <div class="card scene-card">
        <header class="scene-head">
          <h2>机巢 3D 示意<small>{{ viewLabel }}视角 · 无人机居中</small></h2>
          <div class="scene-tools">
            <label v-if="mode === 'sim'" class="check">
              <input v-model="hasUav" type="checkbox" />停机坪有无人机（模拟）
            </label>
            <div class="seg">
              <button type="button" :class="{ 'is-on': mode === 'sim' }" @click="switchMode('sim')">
                模拟
              </button>
              <button type="button" :class="{ 'is-on': mode === 'live' }" @click="switchMode('live')">
                实机
              </button>
            </div>
            <span class="mode-pill" :class="{ 'is-live': mode === 'live' }">{{ modeText }}</span>
          </div>
        </header>

        <div class="stage">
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
            :has-uav="hasUav"
            @label-click="onSceneLabelClick"
          />

          <div class="stage-views">
            <button
              v-for="view in VIEWS"
              :key="view.key"
              type="button"
              :class="{ 'is-on': sceneView === view.key }"
              @click="switchView(view.key)"
            >
              {{ view.label }}
            </button>
          </div>

          <span v-if="busy" class="stage-busy">执行中 · {{ busyCmd }}</span>
        </div>

        <div class="chips">
          <span v-for="chip in statusChips" :key="chip.label" class="chip">
            {{ chip.label }}<b>{{ chip.value }}</b>
          </span>
        </div>

        <p class="hint">
          左键旋转 · 右键平移 · 滚轮缩放。点击场景里的标签（HOME / 电池仓 / M400 / WORK
          ZERO）会直接发送对应的单步指令{{ mode === 'live' ? '，实机模式下机械臂按轴坐标示意。' : '。' }}
        </p>
      </div>
    </section>

    <aside class="console">
      <div class="card console-card">
        <nav class="tabs">
          <button
            v-for="item in TABS"
            :key="item.key"
            type="button"
            :class="{ 'is-on': tab === item.key }"
            @click="tab = item.key"
          >
            {{ item.label }}
            <span v-if="item.key === 'log' && logBadge" class="badge">{{ logBadge }}</span>
          </button>
        </nav>

        <div class="console-body">
          <!-- 单步调试 -->
          <div v-show="tab === 'step'" class="pane">
            <template v-if="mode === 'sim'">
              <div v-for="seq in ARM_SEQUENCES" :key="seq.key" class="seq">
                <span class="seq-title">{{ seq.title }}</span>
                <template v-for="(cmd, index) in seq.cmds" :key="cmd">
                  <i v-if="index">→</i>
                  <code>{{ cmd }}</code>
                </template>
                <button
                  class="btn btn--pri seq-go"
                  type="button"
                  :disabled="busy || seqRunning"
                  @click="runSequence(seq)"
                >
                  依次执行
                </button>
              </div>
            </template>

            <section v-for="group in ARM_STEP_GROUPS" :key="group.key" class="group">
              <h3>{{ group.title }}</h3>
              <div class="cmds">
                <button
                  v-for="item in group.items"
                  :key="item.cmd"
                  type="button"
                  class="cmd"
                  :class="cmdClass(item.cmd)"
                  :disabled="busy || seqRunning"
                  :title="`${item.cmd}${item.note ? ` · ${item.note}` : ''}`"
                  @click="requestCommand('step', item)"
                >
                  <b>{{ item.label }}</b>
                  <code>{{ item.cmd }}</code>
                  <small v-if="item.note">{{ item.note }}</small>
                  <i v-if="item.verified" class="v" title="Apifox 标注已验证">√</i>
                </button>
              </div>
            </section>

            <div class="custom">
              <input
                v-model="customStep"
                placeholder="自定义 cmd（回车发送）"
                @keydown.enter.prevent="sendCustom('step')"
              />
              <button class="btn" type="button" :disabled="busy" @click="sendCustom('step')">
                发送
              </button>
            </div>
          </div>

          <!-- 点动调试 -->
          <div v-show="tab === 'jog'" class="pane">
            <div class="pane-tools">
              <label class="check">
                <input v-model="lockMode" type="checkbox" />锁定模式（鼠标点一下开始，再点停止）
              </label>
              <span class="grow" />
              <button class="btn btn--danger" type="button" @click="stopAllJog">
                全部停止（空格）
              </button>
            </div>

            <div class="pad">
              <div class="pad-head">
                <b>机械臂三维微分操纵盘 (轴 0~2)</b>
                <span v-if="mode === 'sim'" class="pad-speed">
                  微分步长
                  <input v-model.number="jogStep" type="range" min="1" max="10" step="0.5" />
                  <em>{{ jogStep.toFixed(1) }} /帧</em>
                </span>
                <span v-else class="pad-speed">步长由设备决定</span>
              </div>

              <div class="pad-grid">
                <template v-for="(cell, index) in PAD_CELLS" :key="index">
                  <div v-if="cell.kind === 'empty'" />
                  <div
                    v-else-if="cell.kind === 'center'"
                    class="pad-center"
                    :class="{ 'is-live': jogActives.length > 0 }"
                  >
                    <template v-if="jogActives.length">
                      ● 移动中<br />
                      <span v-for="text in jogActives" :key="text">{{ text }}</span>
                    </template>
                    <template v-else>长按点动<br />松开急停</template>
                  </div>
                  <button
                    v-else
                    type="button"
                    class="pad-btn"
                    :class="{ 'is-on': jogging[cell.num] === cell.dir, 'is-z': cell.z }"
                    @pointerdown="onPadPointerDown($event, cell.num, cell.dir)"
                    @pointerup="onPadPointerUp(cell.num)"
                    @pointercancel="onPadPointerUp(cell.num)"
                    @contextmenu.prevent
                  >
                    <span>{{ cell.text }} ({{ cell.key }})</span>
                    <small>{{ cell.tag }}</small>
                  </button>
                </template>
              </div>

              <div class="pad-reads">
                <div v-for="meta in ARM_AXIS_META.slice(0, 3)" :key="meta.num" class="read">
                  <span>{{ meta.name }}</span>
                  <em>{{ Math.round(axes[meta.num]) }}</em>
                  <div class="bar"><i :style="{ width: `${axisPercent(meta.num)}%` }" /></div>
                </div>
              </div>
            </div>

            <div class="pad">
              <div class="pad-head"><b>升降 / 归中 / 收桨 (轴 3~7)</b></div>
              <div v-for="meta in ARM_AXIS_META.slice(3)" :key="meta.num" class="aux-row">
                <div class="aux-name">
                  <b>{{ meta.name }}</b>
                  <span>轴 {{ meta.num }} · 当前 <em>{{ Math.round(axes[meta.num]) }}</em></span>
                </div>
                <div class="bar"><i :style="{ width: `${axisPercent(meta.num)}%` }" /></div>
                <div class="aux-btns">
                  <button
                    type="button"
                    class="pad-btn pad-btn--sm"
                    :class="{ 'is-on': jogging[meta.num] === -1 }"
                    @pointerdown="onPadPointerDown($event, meta.num, -1)"
                    @pointerup="onPadPointerUp(meta.num)"
                    @pointercancel="onPadPointerUp(meta.num)"
                  >
                    {{ meta.neg }}
                    <small v-if="auxKey(meta.num, -1)">({{ auxKey(meta.num, -1) }})</small>
                  </button>
                  <button
                    type="button"
                    class="pad-btn pad-btn--sm"
                    :class="{ 'is-on': jogging[meta.num] === 1 }"
                    @pointerdown="onPadPointerDown($event, meta.num, 1)"
                    @pointerup="onPadPointerUp(meta.num)"
                    @pointercancel="onPadPointerUp(meta.num)"
                  >
                    {{ meta.pos }}
                    <small v-if="auxKey(meta.num, 1)">({{ auxKey(meta.num, 1) }})</small>
                  </button>
                </div>
              </div>
            </div>

            <p class="hint">
              按住移动，松开急停（POST /api/jobDebug：按下 enable=true，松开 enable=false，无速度参数）。键盘：W/S
              前后、A/D 左右、Q/E 下上、R/F 升降平台上下，空格全部停止；在输入框里打字时不生效。
            </p>
          </div>

          <!-- 功能调试 -->
          <div v-show="tab === 'func'" class="pane">
            <div v-if="mode === 'sim'" class="chips">
              <span v-for="chip in deviceChips" :key="chip.label" class="chip">
                {{ chip.label }}<b>{{ chip.value }}</b>
              </span>
            </div>

            <section v-for="group in ARM_FUNC_GROUPS" :key="group.key" class="group">
              <h3>{{ group.title }}</h3>
              <div class="cmds">
                <button
                  v-for="item in group.items"
                  :key="item.cmd"
                  type="button"
                  class="cmd"
                  :class="cmdClass(item.cmd)"
                  :disabled="busy || seqRunning"
                  :title="`${item.cmd}${item.note ? ` · ${item.note}` : ''}`"
                  @click="requestCommand('func', item)"
                >
                  <b>{{ item.label }}</b>
                  <code>{{ item.cmd }}</code>
                  <small v-if="item.note">{{ item.note }}</small>
                  <i v-if="item.verified" class="v" title="Apifox 标注已验证">√</i>
                </button>
              </div>
            </section>

            <div class="custom">
              <input
                v-model="customFunc"
                placeholder="自定义 cmd（回车发送）"
                @keydown.enter.prevent="sendCustom('func')"
              />
              <button class="btn" type="button" :disabled="busy" @click="sendCustom('func')">
                发送
              </button>
            </div>

            <p class="hint">
              功能调试 = 流程类动作 + 单独功能动作（POST /api/functionDebug）。「√」为 Apifox
              标注已验证。文档里「开启灯光」与「结束推流」都写成 liveOff，已按推流处理，灯光开启请以实机为准。
            </p>
          </div>

          <!-- 坐标 -->
          <div v-show="tab === 'coord'" class="pane">
            <div class="coord-head">
              <div class="seg seg--sm">
                <button
                  type="button"
                  :class="{ 'is-on': coordTab === 'axes' }"
                  @click="coordTab = 'axes'"
                >
                  批量获取坐标
                </button>
                <button
                  type="button"
                  :class="{ 'is-on': coordTab === 'init' }"
                  @click="coordTab = 'init'"
                >
                  初始坐标
                </button>
              </div>
              <span class="muted">{{ lastAxisTime ? `更新于 ${lastAxisTime}` : '尚未获取' }}</span>
            </div>

            <div v-show="coordTab === 'axes'">
              <div class="pane-tools">
                <button class="btn btn--pri" type="button" :disabled="loadingAxis" @click="refreshAxis()">
                  <AppIcon name="refresh" :size="13" :class="{ spin: loadingAxis }" />批量获取坐标
                </button>
                <label class="check">
                  <input v-model="autoRefresh" type="checkbox" />单步/功能调试后自动获取
                </label>
              </div>

              <div class="axis-grid">
                <div v-for="meta in ARM_AXIS_META" :key="meta.num" class="axis">
                  <span class="axis-n">轴 {{ meta.num }}</span>
                  <b class="axis-name">{{ meta.name }}</b>
                  <strong class="axis-val">{{ Math.round(axes[meta.num]) }}</strong>
                  <span class="axis-delta" :class="deltaTone(meta.num)">
                    {{ deltaText(meta.num) }}
                  </span>
                </div>
              </div>

              <p class="hint">
                GET /api/getAxisPosition：作业完成后各轴（元器件）的当前坐标，角标为较上一次获取的变化量。
              </p>
            </div>

            <div v-show="coordTab === 'init'">
              <div class="pane-tools">
                <button class="btn btn--pri" type="button" :disabled="loadingInit" @click="loadInitial()">
                  读取初始坐标
                </button>
                <label class="search">
                  <AppIcon name="search" :size="13" />
                  <input v-model="initQuery" placeholder="搜索名称 / ID" />
                </label>
                <span class="grow" />
                <span class="muted">橙色=实时≠默认；写入框橙底=待写入</span>
              </div>

              <div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th class="col-id">ID</th>
                      <th class="col-default">默认坐标</th>
                      <th class="col-live">实时坐标</th>
                      <th class="col-write">写入坐标</th>
                      <th class="col-actions">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="coord in filteredInit" :key="coord.id">
                      <td class="cell-name">{{ coord.name }}</td>
                      <td class="mono">{{ coord.id }}</td>
                      <td class="mono" :class="{ 'is-diff': defaultIsDifferent(coord) }">
                        {{ coord.defaultPosition }}
                      </td>
                      <td class="mono">{{ coord.realPosition }}</td>
                      <td>
                        <input
                          v-model="initDrafts[coord.id]"
                          class="num"
                          :class="{ 'is-dirty': draftIsDirty(coord) }"
                          inputmode="numeric"
                          placeholder="请输入"
                        />
                      </td>
                      <td class="cell-actions">
                        <button
                          type="button"
                          :disabled="axisIndexForName(coord.name) < 0"
                          title="读取对应轴的当前坐标"
                          @click="useCurrent(coord)"
                        >
                          取当前
                        </button>
                        <button type="button" @click="resetDraft(coord)">取默认</button>
                        <button class="is-primary" type="button" @click="writeCoord(coord)">
                          写入
                        </button>
                      </td>
                    </tr>
                    <tr v-if="!filteredInit.length">
                      <td colspan="6" class="empty">暂无数据，点击「读取初始坐标」</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <p class="hint">
                GET /api/getInitialPosition + POST /api/setInitialPosition。实时坐标与默认坐标由接口返回；「取当前」会将对应轴的当前坐标填入写入框，「取默认」会填入默认坐标。
              </p>
            </div>
          </div>

          <!-- 日志 -->
          <div v-show="tab === 'log'" class="pane">
            <div class="pane-tools">
              <label class="check">
                <input v-model="logErrOnly" type="checkbox" />仅看失败
              </label>
              <span class="grow" />
              <span class="muted">{{ filteredLogs.length }} 条</span>
              <button class="btn" type="button" @click="clearLogs">清空</button>
            </div>

            <div class="log-list">
              <p v-if="!filteredLogs.length" class="empty">暂无请求记录</p>
              <article
                v-for="item in filteredLogs"
                :key="item.id"
                class="log-item"
                :class="{ 'is-err': !item.ok }"
              >
                <div class="log-row">
                  <span class="log-method">{{ item.method }}</span>
                  <b>{{ item.path }}</b>
                  <span class="log-state">{{ item.ok ? '✓' : '✗' }}</span>
                  <span class="log-time">{{ item.time }} · {{ item.ms }}ms</span>
                </div>
                <pre v-if="item.request !== undefined">→ {{ formatJson(item.request) }}</pre>
                <pre>← {{ formatJson(item.response) }}</pre>
              </article>
            </div>
          </div>
        </div>
      </div>
    </aside>

    <AppConfirm
      :open="pending !== null"
      :title="pending ? `确认执行「${pending.command.label}」` : '确认执行'"
      :message="
        pending
          ? `将提交 ${pending.command.cmd} 到 ${
              pending.kind === 'step' ? '/api/stepDebug' : '/api/functionDebug'
            }（data 为 {}）。`
          : ''
      "
      detail="指令会直接驱动机构，请确认作业区无人、夹爪与电池状态安全。"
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
  --warn: var(--warning);
  --ok: var(--success);
  --danger: var(--danger);
  --mono: 'JetBrains Mono', 'SF Mono', Consolas, ui-monospace, monospace;
  --font-xs: 12px;
  --font-sm: 13px;
  --font-md: 14px;

  display: grid;
  grid-template-columns: minmax(0, 1fr) 560px;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background:
    radial-gradient(900px 620px at 92% -10%, rgba(146, 197, 255, 0.45), transparent 70%),
    linear-gradient(160deg, #e6f0ff, #f6faff 50%, #dfeeff);
  color: var(--ink);
  font-size: 14px;
}

/* ---------------- 通用 ---------------- */

.card {
  padding: 14px 16px;
  margin-bottom: 0;
  border: 1px solid rgba(255, 255, 255, 0.92);
  border-radius: 18px;
  background: rgba(255, 255, 255, 0.82);
  box-shadow: 0 10px 30px rgba(31, 107, 255, 0.09);
  backdrop-filter: blur(12px);
}

.check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-3);
  font-size: var(--font-xs);
  white-space: nowrap;
  cursor: pointer;
}

.check input {
  accent-color: var(--accent);
}

.grow {
  flex: 1;
}

.muted {
  color: var(--ink-3);
  font-size: var(--font-xs);
}

.hint {
  margin: 8px 0 0;
  color: var(--ink-3);
  font-size: var(--font-xs);
  line-height: 1.6;
}

.seg {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: var(--surface-3);
}

.seg button {
  padding: 4px 12px;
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
  padding: 4px 11px;
  font-size: var(--font-xs);
}

.mode-pill {
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--success-weak);
  color: var(--success);
  font-size: 11.5px;
  font-weight: 700;
  white-space: nowrap;
}

.mode-pill.is-live {
  background: var(--warning-weak);
  color: var(--warning);
}

.btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border: 1px solid var(--line-2);
  border-radius: 9px;
  background: var(--surface);
  color: var(--ink-2);
  font-size: var(--font-sm);
  white-space: nowrap;
  cursor: pointer;
  transition: 0.16s ease;
}

.btn:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--primary-weak);
}

.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn--pri {
  border: 0;
  background: linear-gradient(135deg, var(--primary), #52a0ff);
  color: #fff;
  font-weight: 600;
  box-shadow: 0 8px 18px -10px rgba(31, 107, 255, 0.9);
}

.btn--pri:hover:not(:disabled) {
  color: #fff;
  background: linear-gradient(135deg, var(--primary), #52a0ff);
}

.btn--danger {
  border-color: rgba(238, 77, 92, 0.3);
  background: var(--danger-weak);
  color: var(--danger);
  font-weight: 600;
}

.btn--danger:hover:not(:disabled) {
  border-color: rgba(238, 77, 92, 0.5);
  color: var(--danger);
  background: color-mix(in srgb, var(--danger) 12%, var(--surface));
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin-top: 10px;
}

.chip {
  padding: 2px 10px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.9);
  color: var(--ink-3);
  font-size: var(--font-xs);
}

.chip b {
  margin-left: 4px;
  color: var(--ink-2);
  font-weight: 600;
}

/* ---------------- 3D 舞台 ---------------- */

.scene-col {
  display: flex;
  min-width: 0;
  min-height: 0;
  padding: 16px 8px 16px 16px;
}

.scene-card {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  border-radius: 18px;
}

.scene-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 10px;
}

.scene-head h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

.scene-head h2 small {
  margin-left: 8px;
  color: var(--ink-3);
  font-size: var(--font-xs);
  font-weight: 400;
}

.scene-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.stage {
  position: relative;
  flex: 1;
  min-height: 220px;
  overflow: hidden;
  border-radius: 14px;
  background:
    radial-gradient(ellipse at 50% 18%, rgba(255, 255, 255, 0.96) 0%, rgba(255, 255, 255, 0) 52%),
    radial-gradient(circle at 50% 48%, #f5faff 0%, #e7f2ff 48%, #d9eafd 100%);
  touch-action: none;
}

.stage-views {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 3;
  display: flex;
  gap: 3px;
  padding: 3px;
  border: 1px solid rgba(255, 255, 255, 0.9);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.78);
  box-shadow: 0 8px 22px rgba(30, 80, 170, 0.1);
  backdrop-filter: blur(10px);
}

.stage-views button {
  padding: 3px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-3);
  font-size: var(--font-xs);
  font-weight: 600;
  cursor: pointer;
  transition: 0.16s ease;
}

.stage-views button:hover {
  background: #fff;
  color: var(--primary);
}

.stage-views button.is-on {
  background: var(--primary);
  color: #fff;
}

.stage-busy {
  position: absolute;
  bottom: 12px;
  left: 12px;
  z-index: 3;
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(255, 246, 230, 0.92);
  color: var(--warning);
  font-size: var(--font-xs);
  font-weight: 700;
  box-shadow: 0 6px 16px rgba(30, 80, 170, 0.1);
  backdrop-filter: blur(8px);
}

/* ---------------- 右栏 ---------------- */

.console {
  display: flex;
  min-width: 0;
  min-height: 0;
  padding: 16px 18px 16px 8px;
}

.console-card {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 12px 14px 16px;
}

.tabs {
  display: flex;
  gap: 4px;
  padding: 4px;
  margin-bottom: 14px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface-3);
}

.tabs > button {
  position: relative;
  flex: 1;
  padding: 8px 4px;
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

.tabs > button:hover {
  color: var(--ink);
}

.tabs > button.is-on {
  background: #fff;
  color: var(--primary);
  box-shadow: 0 2px 8px rgba(42, 107, 255, 0.16);
}

.badge {
  display: inline-block;
  min-width: 17px;
  height: 17px;
  margin-left: 5px;
  padding: 0 5px;
  border-radius: 99px;
  background: var(--danger);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
  line-height: 17px;
  text-align: center;
  vertical-align: 1px;
}

.console-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
  scrollbar-width: thin;
}

.pane {
  padding: 0;
}

.pane-tools {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 9px;
  margin-bottom: 11px;
}

/* ---------------- 单步 / 功能 ---------------- */

.seq {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
  padding: 9px 12px;
  border: 1px dashed #b7d2f7;
  border-radius: 12px;
  background: linear-gradient(135deg, #f0f6ff, #e6f3ff);
}

.seq-title {
  margin-right: 4px;
  color: var(--ink-2);
  font-size: var(--font-sm);
  font-weight: 600;
}

.seq i {
  color: var(--ink-3);
  font-style: normal;
  font-size: 11px;
}

.seq code {
  padding: 0 6px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: #fff;
  color: var(--primary);
  font-family: var(--mono);
  font-size: 11.5px;
}

.seq-go {
  margin-left: auto;
}

.group {
  margin-bottom: 14px;
}

.group h3 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
  color: var(--ink-3);
  font-size: var(--font-sm);
  font-weight: 600;
}

.group h3::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--line);
}

.cmds {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 8px;
}

.cmd {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 8px 11px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  transition: 0.15s ease;
}

.cmd:hover:not(:disabled) {
  transform: translateY(-1px);
  border-color: rgba(31, 107, 255, 0.36);
  box-shadow: 0 6px 16px -10px rgba(31, 107, 255, 0.9);
}

.cmd:disabled {
  cursor: wait;
}

.cmd b {
  font-size: 13.5px;
  font-weight: 600;
}

.cmd code {
  color: var(--primary);
  font-family: var(--mono);
  font-size: 11.5px;
}

.cmd small {
  color: var(--ink-3);
  font-size: 11.5px;
  line-height: 1.35;
}

.cmd .v {
  position: absolute;
  top: 6px;
  right: 8px;
  color: var(--ok);
  font-size: 11px;
  font-style: normal;
  font-weight: 700;
}

.cmd.is-blocked {
  border-style: dashed;
  opacity: 0.62;
}

.cmd.is-running {
  border-color: var(--primary);
  background: var(--primary-weak);
  opacity: 1;
  animation: cmd-pulse 1s infinite;
}

.cmd.is-ok {
  border-color: var(--ok);
  background: #effbf6;
}

.cmd.is-err {
  border-color: var(--danger);
  background: #fff2f2;
}

@keyframes cmd-pulse {
  50% {
    box-shadow: 0 0 0 4px rgba(42, 107, 255, 0.18);
  }
}

.is-busy .cmd:not(.is-running) {
  opacity: 0.5;
  pointer-events: none;
}

.custom {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}

.custom input {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 11px;
  border: 1px solid var(--line-2);
  border-radius: 10px;
  outline: 0;
  background: var(--surface);
  color: var(--ink);
  font: inherit;
}

.custom input:focus {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px rgba(31, 107, 255, 0.12);
}

/* ---------------- 点动手柄 ---------------- */

.pad {
  margin-bottom: 12px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: linear-gradient(160deg, rgba(255, 255, 255, 0.97), rgba(246, 250, 255, 0.94));
  color: var(--ink);
  box-shadow: 0 10px 26px -18px rgba(31, 107, 255, 0.55), inset 0 1px 0 #fff;
}

.pad-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
}

.pad-head b {
  display: inline-flex;
  align-items: center;
  color: var(--ink-2);
  font-size: 13.5px;
}

.pad-head b::before {
  content: '';
  width: 6px;
  height: 6px;
  margin-right: 7px;
  border-radius: 50%;
  background: var(--accent);
}

.pad-speed {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 3px 10px;
  border: 1px solid var(--primary-weak);
  border-radius: 999px;
  background: var(--primary-weak);
  color: var(--primary);
  font-family: var(--mono);
  font-size: var(--font-xs);
  font-weight: 700;
}

.pad-speed input {
  width: 84px;
  accent-color: var(--primary);
}

.pad-speed em {
  font-style: normal;
  font-variant-numeric: tabular-nums;
}

.pad-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
}

.pad-center {
  display: grid;
  place-items: center;
  min-height: 64px;
  padding: 8px;
  border: 1px dashed var(--line-2);
  border-radius: 12px;
  background: var(--surface-2);
  color: var(--ink-3);
  font-size: var(--font-xs);
  line-height: 1.55;
  text-align: center;
}

.pad-center.is-live {
  border-style: solid;
  border-color: rgba(58, 99, 196, 0.45);
  background: var(--primary-weak);
  color: var(--primary);
  font-weight: 600;
  box-shadow: inset 0 0 0 1px rgba(58, 99, 196, 0.1);
}

.pad-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 14px 6px;
  border: 1px solid var(--line-2);
  border-radius: 12px;
  background: var(--surface);
  color: var(--primary);
  font-size: var(--font-md);
  font-weight: 700;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
  box-shadow: var(--shadow-sm);
  transition: background 0.12s, border-color 0.12s, box-shadow 0.12s, transform 0.08s;
}

.pad-btn small {
  color: var(--text-4);
  font-family: var(--mono);
  font-size: 11px;
  font-weight: 400;
}

.pad-btn:hover:not(.is-on) {
  border-color: rgba(58, 99, 196, 0.5);
  background: var(--primary-weak);
}

.pad-btn.is-on {
  border-color: transparent;
  background: linear-gradient(135deg, var(--primary), #52a0ff);
  color: #fff;
  box-shadow: 0 0 0 3px rgba(58, 99, 196, 0.16), 0 10px 20px -12px rgba(31, 107, 255, 0.9);
  transform: scale(0.97);
}

.pad-btn.is-on small {
  color: rgba(255, 255, 255, 0.82);
}

.pad-btn.is-z {
  color: var(--warning);
}

.pad-btn.is-z:hover:not(.is-on) {
  border-color: rgba(168, 113, 42, 0.45);
  background: var(--warning-weak);
}

.pad-btn.is-z.is-on {
  border-color: transparent;
  background: linear-gradient(135deg, #c8871f, #e8a33c);
  color: #fff;
  box-shadow: 0 0 0 3px rgba(200, 135, 31, 0.18), 0 10px 20px -12px rgba(184, 121, 31, 0.9);
}

.pad-btn.is-z.is-on small {
  color: rgba(255, 255, 255, 0.85);
}

.pad-btn--sm {
  flex-direction: row;
  gap: 5px;
  min-width: 92px;
  padding: 8px 10px;
  font-size: var(--font-sm);
}

.pad-btn--sm small {
  font-size: 10.5px;
}

.pad-reads {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-top: 12px;
}

.read {
  padding: 7px 10px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface-2);
}

.read span {
  display: block;
  color: var(--ink-3);
  font-size: 11px;
}

.read em {
  color: var(--ink);
  font-family: var(--mono);
  font-size: 18px;
  font-style: normal;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.bar {
  height: 6px;
  margin-top: 4px;
  overflow: hidden;
  border-radius: 9px;
  background: var(--surface-3);
}

.bar i {
  display: block;
  width: 0;
  height: 100%;
  border-radius: 9px;
  background: linear-gradient(90deg, var(--primary), #52a0ff);
  transition: width 0.2s ease;
}

.aux-row {
  display: grid;
  grid-template-columns: 1.1fr 1fr auto;
  align-items: center;
  gap: 10px;
  padding: 9px 0;
  border-top: 1px solid var(--line);
}

.aux-row:first-of-type {
  border-top: 0;
}

.aux-name b {
  display: block;
  color: var(--ink-2);
  font-size: var(--font-sm);
}

.aux-name span {
  color: var(--ink-3);
  font-size: 11.5px;
}

.aux-name em {
  color: var(--ink);
  font-style: normal;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.aux-btns {
  display: flex;
  gap: 6px;
}

.aux-row .bar {
  background: var(--surface-3);
}

/* ---------------- 坐标 ---------------- */

.coord-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.axis-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  gap: 8px;
}

.axis {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 8px 11px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: #fff;
}

.axis-n {
  color: var(--text-4);
  font-size: 11px;
}

.axis-name {
  color: var(--ink-2);
  font-size: 12.5px;
  font-weight: 600;
}

.axis-val {
  color: var(--primary);
  font-family: var(--mono);
  font-size: 22px;
  font-weight: 700;
  line-height: 1.25;
  font-variant-numeric: tabular-nums;
}

.axis-delta {
  color: var(--ink-3);
  font-family: var(--mono);
  font-size: var(--font-xs);
}

.axis-delta.up {
  color: var(--ok);
}

.axis-delta.down {
  color: var(--danger);
}

.search {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--line-2);
  border-radius: 9px;
  background: var(--surface);
  color: var(--ink-3);
}

.search input {
  width: 150px;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
  font-size: var(--font-sm);
}

.table-wrap {
  max-height: calc(100vh - 286px);
  min-height: 240px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--surface);
}

.table-wrap table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--font-sm);
}

.table-wrap th {
  position: sticky;
  top: 0;
  z-index: 1;
  padding: 7px 7px;
  background: var(--surface-2);
  color: var(--ink-3);
  font-size: var(--font-xs);
  font-weight: 600;
  text-align: center;
  white-space: nowrap;
}

.table-wrap td {
  padding: 5px 7px;
  border-top: 1px solid var(--line);
  color: var(--ink-2);
  text-align: center;
}

.table-wrap tbody tr:nth-child(even) {
  background: color-mix(in srgb, var(--primary-weak) 65%, var(--surface));
}

.col-id {
  width: 44px;
}

.col-default {
  width: 60px;
}

.col-live {
  width: 60px;
}

.col-write {
  width: 88px;
}

.col-actions {
  width: 140px;
}

.cell-name {
  line-height: 1.35;
  word-break: break-all;
}

.mono {
  font-family: var(--mono);
}

.mono.is-diff {
  color: var(--warning);
  font-weight: 700;
}

.num {
  width: 100%;
  min-width: 0;
  height: 28px;
  padding: 0 7px;
  border: 1px solid var(--line-2);
  border-radius: 6px;
  outline: 0;
  background: var(--surface);
  color: var(--ink);
  font-family: var(--mono);
  font-size: var(--font-sm);
}

.num:focus {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px rgba(31, 107, 255, 0.12);
}

.num.is-dirty {
  border-color: rgba(212, 136, 13, 0.6);
  background: #fff9ea;
  color: var(--warning);
}

.cell-actions {
  white-space: nowrap;
  text-align: center;
}

.cell-actions button {
  height: 26px;
  margin-left: 2px;
  padding: 0 4px;
  border: 1px solid var(--line-2);
  border-radius: 7px;
  background: var(--surface);
  color: var(--ink-2);
  font-size: var(--font-xs);
  cursor: pointer;
}

.cell-actions button:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--primary-weak);
}

.cell-actions button:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.cell-actions button.is-primary {
  border-color: var(--primary);
  background: var(--primary);
  color: #fff;
}

.cell-actions button.is-primary:hover {
  color: #fff;
  background: var(--primary);
}

.empty {
  padding: 18px 0;
  color: var(--ink-3);
  font-size: var(--font-xs);
  text-align: center;
}

/* ---------------- 日志 ---------------- */

.log-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.log-item {
  padding: 6px 9px;
  border-left: 3px solid var(--ok);
  border-radius: 8px;
  background: var(--surface);
}

.log-item.is-err {
  border-left-color: var(--danger);
  background: #fff6f6;
}

.log-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.log-method {
  color: var(--primary);
  font-family: var(--mono);
  font-size: 11px;
  font-weight: 700;
}

.log-row b {
  color: var(--ink-2);
  font-size: var(--font-sm);
  font-weight: 600;
  word-break: break-all;
}

.log-state {
  color: var(--ok);
  font-weight: 700;
}

.log-item.is-err .log-state {
  color: var(--danger);
}

.log-time {
  margin-left: auto;
  color: var(--text-4);
  font-size: 11px;
}

.log-item pre {
  margin: 3px 0 0;
  color: #34507a;
  font-family: var(--mono);
  font-size: 11.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
}

:deep(.spin) {
  animation: debug-spin 0.9s linear infinite;
}

@keyframes debug-spin {
  to {
    transform: rotate(360deg);
  }
}

/* ---------------- 响应式 ---------------- */

@media (max-width: 1280px) {
  .arm-console {
    grid-template-columns: minmax(0, 1fr) 500px;
  }
}

@media (max-width: 1100px) {
  .arm-console {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(260px, 44vh) minmax(0, 1fr);
  }

  .scene-col {
    padding: 12px 12px 0;
  }

  .console {
    padding: 12px;
  }

  .table-wrap {
    max-height: 320px;
  }
}

@media (max-width: 720px) {
  .cmds {
    grid-template-columns: minmax(0, 1fr);
  }

  .pad-reads {
    grid-template-columns: minmax(0, 1fr);
  }

  .aux-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .aux-btns .pad-btn {
    flex: 1;
  }

  .search input {
    width: 100px;
  }

  .scene-head,
  .scene-tools {
    gap: 8px;
  }
}
</style>
