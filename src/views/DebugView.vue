<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import AppConfirm from '@/components/AppConfirm.vue'
import AppIcon from '@/components/AppIcon.vue'
import { fetchAxisPosition, fetchPlcErrors, fetchRunStatus, stepDebug } from '@/api/endpoints'
import type { AxisError, DebugPayload, RunStatus } from '@/api/types'
import { DOOR_TEXT, LIFT_TEXT } from '@/stores/nest'
import { useToast } from '@/composables/toast'

import statusIcon from '@/assets/images/status_icon.png'
import batteryIcon from '@/assets/images/battery_icon.png'
import liftIcon from '@/assets/images/26_lift.png'
import droneIcon from '@/assets/images/15_drone.png'
import doorClosedIcon from '@/assets/images/12_door_closed.png'
import doorOpenIcon from '@/assets/images/11_door_open.png'
import emergencyIcon from '@/assets/images/14_red_warning_beacon.png'
import batteryFullIcon from '@/assets/images/02_battery_full.png'
import batteryEmptyIcon from '@/assets/images/03_battery_empty.png'

interface StepCommand {
  cmd: string
  label: string
  desc: string
  precondition?: string
  icon: string
}

interface StepGroup {
  key: string
  title: string
  icon: string
  commands: StepCommand[]
}

interface DebugLog {
  id: number
  cmd: string
  label: string
  at: number
  status: 'running' | 'success' | 'fail'
  message?: string
}

type CommandFilter = 'all' | 'precondition'
type UtilityTab = 'motion' | 'axis' | 'manual' | 'logs'

interface StatusItem {
  key: string
  label: string
  value: string
  code: number | undefined
  tone: string
  icon: string
  image?: string
}

const STEP_GROUPS: StepGroup[] = [
  {
    key: 'pad',
    title: '停机坪',
    icon: 'arrowUp',
    commands: [
      { cmd: 'liftUp', label: '停机坪升起', desc: '将停机坪升起，作为换电流程起始动作', icon: 'arrowUp' },
      { cmd: 'center', label: '归中', desc: '执行一次归中动作', precondition: '停机坪需停在上方', icon: 'target' },
      { cmd: 'Propeller', label: '收桨', desc: 'M400 执行一次收桨', precondition: '需等归中结束', icon: 'reset' },
    ],
  },
  {
    key: 'arm',
    title: '机械臂移动',
    icon: 'nodes',
    commands: [
      { cmd: 'armToHome', label: '回到 Home 点', desc: '机械臂移动至 Home 点', precondition: '如不在原点，先手动回工作原点', icon: 'landing' },
      { cmd: 'armHomeToZero', label: 'Home → 工作区原点', desc: '从 Home 点推出至工作区原点', precondition: '机械臂需在 Home 点', icon: 'arrowRight' },
      { cmd: 'armWorkToZero', label: '工作区 → 原点', desc: '从工作区回到工作区原点', precondition: '机械臂需在工作区', icon: 'arrowDown' },
      { cmd: 'armToBattery1', label: '电池仓 1', desc: '移动至电池仓 1 号位', precondition: '如不在原点，先手动回工作原点', icon: 'battery' },
      { cmd: 'armToBattery2', label: '电池仓 2', desc: '移动至电池仓 2 号位', precondition: '如不在原点，先手动回工作原点', icon: 'battery' },
      { cmd: 'armToBattery3', label: '电池仓 3', desc: '移动至电池仓 3 号位', precondition: '如不在原点，先手动回工作原点', icon: 'battery' },
      { cmd: 'armToUav', label: 'M400 上方', desc: '移动至 M400 上方', precondition: '如不在原点，先手动回工作原点', icon: 'takeoff' },
    ],
  },
  {
    key: 'jaw',
    title: '夹爪取放',
    icon: 'battery',
    commands: [
      { cmd: 'jawGrabFromBattSlot', label: '从电池仓抓取', desc: '夹爪下探抓起电池仓内的电池', precondition: '机械臂需已到电池仓上方', icon: 'battery' },
      { cmd: 'jawReleaseToBattSlot', label: '放入电池仓', desc: '夹爪下探把电池放入电池仓', precondition: '机械臂需已到电池仓上方', icon: 'battery' },
      { cmd: 'jawGrabFromUav', label: '抓取 M400 电池', desc: '夹爪下探抓起 M400 的电池', precondition: '机械臂需已到无人机上方', icon: 'battery' },
      { cmd: 'jawReleaseToUav', label: '放入 M400', desc: '夹爪下探把电池放回 M400', precondition: '机械臂需已到无人机上方', icon: 'battery' },
      { cmd: 'jawRelease', label: '释放夹爪', desc: '释放夹爪，松开当前夹持物', icon: 'unlock' },
      { cmd: 'jawFixed', label: '紧闭夹爪', desc: '紧闭夹爪，固定当前夹持物', icon: 'lock' },
    ],
  },
  {
    key: 'uav',
    title: '无人机电池',
    icon: 'power',
    commands: [
      { cmd: 'jawUavPower', label: '电池长按 3 秒', desc: '用于 M400 开机 / 关机', precondition: '机械臂需已到无人机上方', icon: 'power' },
      { cmd: 'jawUavMatch', label: '电池长按 5 秒', desc: '用于 M400 电池对频', precondition: '如不在原点，先手动回工作原点', icon: 'radio' },
    ],
  },
]

const COMMAND_SECTIONS = [
  { title: '停机坪与机械臂', keys: ['pad', 'arm'] },
  { title: '夹爪与无人机电池', keys: ['jaw', 'uav'] },
]

const toast = useToast()
const busy = ref(false)
const loadingStatus = ref(false)
const runStatus = ref<RunStatus | null>(null)
const plcErrors = ref<AxisError[] | null>(null)
const axisPosition = ref('')
const gripHasBattery = ref<boolean | null>(null)
const statusError = ref('')
const axisError = ref('')

const searchText = ref('')
const commandFilter = ref<CommandFilter>('all')
const selectedCmd = ref('armToHome')
const utilityTab = ref<UtilityTab>('motion')
const batteryPage = ref(0)

const pendingStep = ref<StepCommand | null>(null)
const pendingManual = ref(false)
const manualCmd = ref('')
const manualData = ref('{}')
const logs = ref<DebugLog[]>([])
let logSeed = 0
let loadSequence = 0

const workStatusMap: Record<number, string> = { 0: '空闲', 1: '运行中', 2: '故障' }
const axisErrorFields = ['axisPowerErr', 'axisStatusErr', 'servoErrorErr', 'servoAxisErr'] as const
const totalCommands = computed(() => STEP_GROUPS.reduce((total, group) => total + group.commands.length, 0))

const statusItems = computed<StatusItem[]>(() => [
  { key: 'workStatus', label: '工作状态', value: runStatus.value ? (workStatusMap[runStatus.value.workStatus] ?? '未知') : '—', code: runStatus.value?.workStatus, tone: runStatus.value?.workStatus === 2 ? 'danger' : runStatus.value?.workStatus === 1 ? 'primary' : 'success', icon: 'overview' },
  { key: 'lift', label: '停机坪', value: runStatus.value ? (LIFT_TEXT[runStatus.value.lift] ?? '未知') : '—', code: runStatus.value?.lift, tone: runStatus.value?.lift === 20 ? 'success' : 'primary', icon: 'arrowUp', image: liftIcon },
  { key: 'haveUav', label: '无人机在舱', value: runStatus.value ? (runStatus.value.haveUav ? '有' : '无') : '—', code: runStatus.value?.haveUav, tone: runStatus.value?.haveUav ? 'success' : 'muted', icon: 'takeoff', image: droneIcon },
  { key: 'door', label: '舱门', value: runStatus.value ? (DOOR_TEXT[runStatus.value.door] ?? '未知') : '—', code: runStatus.value?.door, tone: runStatus.value?.door === 50 ? 'danger' : runStatus.value?.door === 20 ? 'success' : 'warning', icon: 'lock', image: runStatus.value?.door === 10 ? doorOpenIcon : doorClosedIcon },
  { key: 'emgStop', label: '急停', value: runStatus.value ? (runStatus.value.emgStop ? '已触发' : '未触发') : '—', code: runStatus.value?.emgStop, tone: runStatus.value?.emgStop ? 'danger' : 'success', icon: 'alert', image: emergencyIcon },
])

const faultAxes = computed(() => (plcErrors.value ?? []).filter((axis) =>
  axisErrorFields.some((field) => axis[field] && axis[field] !== '0'),
))
const axisFaultCount = computed(() => faultAxes.value.length)
const batterySlots = computed(() => [...(runStatus.value?.battery ?? [])].sort((a, b) => a.num - b.num))
const batteryPages = computed(() => {
  const pages = []
  for (let index = 0; index < batterySlots.value.length; index += 6) {
    pages.push(batterySlots.value.slice(index, index + 6))
  }
  return pages
})

function formatTime(at: string | number): string {
  if (at === '') return '--:--:--'
  const text = String(at).trim()
  const numeric = Number(text)
  const timestamp = /^\d+$/.test(text) ? (numeric < 1e11 ? numeric * 1000 : numeric) : Date.parse(text.replace(/-/g, '/'))
  if (!Number.isFinite(timestamp)) return text
  return new Date(timestamp).toLocaleTimeString('zh-CN', { hour12: false })
}

function findBooleanKey(source: unknown, key: string): boolean | null {
  if (!source || typeof source !== 'object') return null
  const record = source as Record<string, unknown>
  if (key in record) {
    const value = record[key]
    if (typeof value === 'boolean') return value
    if (value === 1 || value === '1' || value === 'true') return true
    if (value === 0 || value === '0' || value === 'false') return false
  }
  for (const value of Object.values(record)) {
    if (value && typeof value === 'object') {
      const result = findBooleanKey(value, key)
      if (result !== null) return result
    }
  }
  return null
}

function filterCommands(group: StepGroup): StepCommand[] {
  const keyword = searchText.value.trim().toLowerCase()
  return group.commands.filter((command) =>
    (commandFilter.value === 'all' || command.precondition)
    && (!keyword || `${command.cmd} ${command.label} ${command.desc} ${command.precondition ?? ''}`.toLowerCase().includes(keyword)),
  )
}

const filteredGroups = computed(() => STEP_GROUPS.map((group) => ({ ...group, commands: filterCommands(group) })))
const filteredCount = computed(() => filteredGroups.value.reduce((total, group) => total + group.commands.length, 0))
const searching = computed(() => Boolean(searchText.value.trim()) || commandFilter.value !== 'all')
const selectedCommand = computed(() => STEP_GROUPS.flatMap((group) => group.commands).find((command) => command.cmd === selectedCmd.value))

function selectCommand(command: StepCommand): void {
  selectedCmd.value = command.cmd
}

watch([searchText, commandFilter], () => {
  const command = filteredGroups.value.flatMap((group) => group.commands)[0]
  selectedCmd.value = command?.cmd ?? ''
})

const pendingDetail = computed(() => {
  const command = pendingStep.value
  if (pendingManual.value) return '自定义命令会直接提交到 /api/stepDebug，请核对命令与参数。'
  if (command?.cmd === 'jawUavPower') return '该动作会对 M400 电池按键长按 3 秒，可能导致无人机开 / 关机。'
  if (command?.cmd === 'jawUavMatch') return '该动作会对 M400 电池按键长按 5 秒，用于电池对频。'
  return '该指令会直接影响机构动作，请先核对现场安全状态。'
})

const pendingMessage = computed(() => {
  if (pendingStep.value) {
    const precondition = pendingStep.value.precondition ? `前提：${pendingStep.value.precondition}。` : ''
    return `${pendingStep.value.desc}。${precondition}`
  }
  return '将提交自定义命令到 /api/stepDebug。'
})

function appendLog(command: string, label: string, status: DebugLog['status'], message?: string): void {
  logs.value.unshift({ id: ++logSeed, cmd: command, label, at: Date.now(), status, message })
  if (logs.value.length > 60) logs.value.pop()
}

async function loadStatus(): Promise<void> {
  const sequence = ++loadSequence
  loadingStatus.value = true
  statusError.value = ''
  axisError.value = ''
  const [statusResult, axisResult, plcResult] = await Promise.allSettled([fetchRunStatus(), fetchAxisPosition(), fetchPlcErrors()])
  if (sequence !== loadSequence) return

  if (statusResult.status === 'fulfilled') {
    runStatus.value = statusResult.value
  } else {
    runStatus.value = null
    statusError.value = statusResult.reason instanceof Error ? statusResult.reason.message : '请检查设备连接'
  }
  if (axisResult.status === 'fulfilled') {
    const payload = axisResult.value
    axisPosition.value = JSON.stringify(payload, null, 2) ?? ''
    gripHasBattery.value = findBooleanKey(payload, 'isGripHaveBattery')
  } else {
    axisPosition.value = ''
    gripHasBattery.value = null
    axisError.value = axisResult.reason instanceof Error ? axisResult.reason.message : '轴坐标暂不可读取'
  }
  if (plcResult.status === 'fulfilled') {
    plcErrors.value = plcResult.value
  } else {
    plcErrors.value = null
    if (!statusError.value) statusError.value = '轴错误状态读取失败，请刷新后重试'
  }
  if (statusResult.status === 'rejected') toast.apiError('读取状态失败', statusResult.reason, statusError.value)
  else if (axisResult.status === 'rejected' || plcResult.status === 'rejected') toast.warning('部分状态读取失败', '请核对轴坐标与轴错误状态')
  loadingStatus.value = false
}

function askStep(command: StepCommand): void {
  selectedCmd.value = command.cmd
  pendingStep.value = command
}

function askManual(): void {
  if (!manualCmd.value.trim()) {
    toast.warning('请填写自定义命令')
    return
  }
  try {
    const data: unknown = JSON.parse(manualData.value)
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      toast.warning('data 必须是 JSON 对象，例如 {}')
      return
    }
    pendingManual.value = true
  } catch {
    toast.warning('data 不是有效的 JSON')
  }
}

function closePending(): void {
  pendingStep.value = null
  pendingManual.value = false
}

async function confirmRun(): Promise<void> {
  const stepCommand = pendingStep.value
  const isManual = pendingManual.value
  closePending()
  busy.value = true

  try {
    if (stepCommand) {
      const payload: DebugPayload = { cmd: stepCommand.cmd, data: {} }
      appendLog(payload.cmd, stepCommand.label, 'running')
      const response = await stepDebug(payload)
      appendLog(payload.cmd, stepCommand.label, 'success', response.msg || '指令已下发')
      toast.success(`${stepCommand.label} 已下发`, response.msg || payload.cmd)
    } else if (isManual) {
      const payload: DebugPayload = { cmd: manualCmd.value.trim(), data: JSON.parse(manualData.value) as Record<string, unknown> }
      appendLog(payload.cmd, payload.cmd, 'running')
      const response = await stepDebug(payload)
      appendLog(payload.cmd, payload.cmd, 'success', response.msg || '指令已下发')
      toast.success('自定义命令已下发', response.msg || payload.cmd)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '请检查设备连接'
    if (stepCommand) appendLog(stepCommand.cmd, stepCommand.label, 'fail', message)
    else if (isManual) appendLog(manualCmd.value.trim(), manualCmd.value.trim(), 'fail', message)
    toast.apiError('调试请求失败', error, message)
  } finally {
    busy.value = false
  }
}

function formatLogTime(at: number): string {
  return new Date(at).toLocaleTimeString('zh-CN', { hour12: false })
}

function axisErrors(axis: AxisError): string {
  return axisErrorFields.filter((field) => axis[field] && axis[field] !== '0')
    .map((field) => `${field}: ${axis[field]}`).join(' · ')
}

watch(batteryPages, () => {
  batteryPage.value = Math.min(batteryPage.value, Math.max(batteryPages.value.length - 1, 0))
})

onMounted(() => {
  void loadStatus()
})
</script>

<template>
  <div class="debug-page">
    <div class="debug-layout">
      <section class="debug-panel safety-panel">
        <header class="debug-panel__head">
          <div class="panel-heading">
            <img :src="statusIcon" alt="" />
            <div><h2>执行前状态</h2><p>动作下发前确认设备处于安全状态</p></div>
          </div>
          <button class="refresh-button" type="button" :disabled="loadingStatus" @click="loadStatus">
            <AppIcon name="refresh" :size="12" :class="{ spin: loadingStatus }" />{{ loadingStatus ? '读取中' : '刷新' }}
          </button>
        </header>
        <div class="status-grid">
          <article v-for="item in statusItems" :key="item.key" class="status-item">
            <span v-if="item.image" class="status-item__visual"><img :src="item.image" alt="" /></span>
            <span v-else class="status-item__icon"><AppIcon :name="item.icon" :size="19" /></span>
            <div><span>{{ item.label }}</span><strong :class="`tone-${item.tone}`"><i />{{ item.value }}</strong><code>{{ item.key }} · {{ item.code ?? '—' }}</code></div>
          </article>
        </div>
        <div class="safety-footer">
          <span v-if="runStatus" class="health-chip" :class="{ 'is-danger': runStatus.emgStop === 1 || runStatus.door === 50 }">
            <AppIcon :name="runStatus.emgStop === 1 || runStatus.door === 50 ? 'alert' : 'check'" :size="12" />
            {{ runStatus.emgStop === 1 || runStatus.door === 50 ? '存在安全风险' : '安全状态已读取' }}
          </span>
          <span v-else class="health-chip is-muted"><AppIcon name="signalOff" :size="12" />等待设备状态</span>
          <button class="axis-health" :class="{ 'is-danger': axisFaultCount > 0, 'is-muted': plcErrors === null }" type="button" title="查看轴错误详情" @click="utilityTab = 'axis'">
            <AppIcon :name="axisFaultCount ? 'alert' : 'shield'" :size="13" />轴错误 {{ plcErrors === null ? '—' : `${axisFaultCount} / ${plcErrors.length}` }}<AppIcon name="chevronRight" :size="12" />
          </button>
          <span class="last-action" :title="runStatus?.lastAction">最后操作 <strong>{{ runStatus?.lastAction || '—' }}</strong><time>{{ formatTime(runStatus?.lastActionTime ?? '') }}</time></span>
        </div>
        <p v-if="statusError" class="inline-error"><AppIcon name="alert" :size="12" />{{ statusError }}</p>
        <div v-if="busy" class="busy-line"><AppIcon name="refresh" :size="12" class="spin" />指令执行中，其他命令已暂时锁定</div>
      </section>

      <section class="debug-panel command-panel">
        <header class="debug-panel__head command-head">
          <div class="panel-heading">
            <span class="hex-icon" aria-hidden="true"><AppIcon name="terminal" :size="15" /></span>
            <div><h2>命令执行台</h2><p><code>POST /api/stepDebug</code> · data 固定为 {}</p></div>
          </div>
          <span class="count-chip">{{ searching ? `${filteredCount} / ` : '' }}{{ totalCommands }} 条 cmd</span>
        </header>
        <div class="command-toolbar">
          <label class="command-search"><AppIcon name="search" :size="14" /><input v-model="searchText" type="search" placeholder="搜索名称或 cmd" aria-label="搜索命令" /><button v-if="searchText" type="button" aria-label="清空搜索" @click="searchText = ''"><AppIcon name="close" :size="12" /></button></label>
          <div class="filter-tabs" aria-label="命令筛选">
            <button type="button" :class="{ 'is-active': commandFilter === 'all' }" @click="commandFilter = 'all'">全部</button>
            <button type="button" :class="{ 'is-active': commandFilter === 'precondition' }" @click="commandFilter = 'precondition'">有前提</button>
          </div>
          <span class="command-tip"><AppIcon name="shield" :size="12" />执行前二次确认</span>
        </div>
        <div class="command-groups">
          <div v-if="!searching" class="command-sections">
            <section v-for="(section, sectionIndex) in COMMAND_SECTIONS" :key="section.title" class="command-section">
              <header class="section-heading"><span>{{ section.title }}</span><span>{{ section.keys.reduce((total, key) => total + (STEP_GROUPS.find((group) => group.key === key)?.commands.length ?? 0), 0) }} 项</span></header>
              <div v-for="key in section.keys" :key="key" class="command-group">
                <div v-if="sectionIndex === 0" class="command-group__label"><AppIcon :name="STEP_GROUPS.find((group) => group.key === key)?.icon ?? 'terminal'" :size="12" />{{ STEP_GROUPS.find((group) => group.key === key)?.title }}</div>
                <div class="command-grid">
                  <button v-for="command in STEP_GROUPS.find((group) => group.key === key)?.commands" :key="command.cmd" class="command-card" :class="{ 'is-selected': selectedCmd === command.cmd }" type="button" :disabled="busy" :title="`${command.desc}${command.precondition ? `；前提：${command.precondition}` : ''}`" @click="selectCommand(command)" @dblclick="askStep(command)">
                    <span class="command-card__icon"><AppIcon :name="command.icon" :size="14" /></span>
                    <span class="command-card__copy"><strong>{{ command.label }}</strong><code>{{ command.cmd }}</code></span>
                    <span v-if="command.precondition" class="precondition-tag">前提</span><AppIcon class="command-card__arrow" name="chevronRight" :size="12" />
                  </button>
                </div>
              </div>
            </section>
          </div>
          <div v-else class="command-sections search-results">
            <section v-for="group in filteredGroups.filter((item) => item.commands.length)" :key="group.key" class="command-group">
              <div class="command-group__label"><AppIcon :name="group.icon" :size="12" />{{ group.title }} · {{ group.commands.length }}</div>
              <div class="command-grid">
                <button v-for="command in group.commands" :key="command.cmd" class="command-card" :class="{ 'is-selected': selectedCmd === command.cmd }" type="button" :disabled="busy" :title="`${command.desc}${command.precondition ? `；前提：${command.precondition}` : ''}`" @click="selectCommand(command)" @dblclick="askStep(command)">
                  <span class="command-card__icon"><AppIcon :name="command.icon" :size="14" /></span>
                  <span class="command-card__copy"><strong>{{ command.label }}</strong><code>{{ command.cmd }}</code></span>
                  <span v-if="command.precondition" class="precondition-tag">前提</span><AppIcon class="command-card__arrow" name="chevronRight" :size="12" />
                </button>
              </div>
            </section>
            <div v-if="!filteredCount" class="command-empty"><AppIcon name="search" :size="22" /><span>没有匹配的命令</span><button type="button" @click="searchText = ''; commandFilter = 'all'">重置筛选</button></div>
          </div>
          <footer v-if="selectedCommand" class="selected-command">
            <span class="selected-command__icon"><AppIcon :name="selectedCommand.icon" :size="19" /></span>
            <div class="selected-command__copy">
              <div><strong>{{ selectedCommand.label }}</strong><code>{{ selectedCommand.cmd }}</code><span>data: {{ '{}' }}</span></div>
              <p>{{ selectedCommand.desc }}</p>
              <p :class="{ 'has-precondition': selectedCommand.precondition }"><AppIcon :name="selectedCommand.precondition ? 'alert' : 'check'" :size="11" />{{ selectedCommand.precondition ? `前提：${selectedCommand.precondition}` : '无额外前提 · 仍需确认现场机构周边安全' }}</p>
            </div>
            <button class="execute-button" type="button" :disabled="busy" @click="askStep(selectedCommand)"><AppIcon name="play" :size="13" />确认并执行</button>
          </footer>
        </div>
      </section>

      <section class="debug-panel utility-panel">
        <header class="debug-panel__head utility-head">
          <nav class="utility-tabs" aria-label="调试详情">
            <button type="button" :class="{ 'is-active': utilityTab === 'motion' }" @click="utilityTab = 'motion'"><AppIcon name="battery" :size="14" />夹爪与电池</button>
            <button type="button" :class="{ 'is-active': utilityTab === 'axis' }" @click="utilityTab = 'axis'"><AppIcon name="nodes" :size="14" />轴诊断<span v-if="axisFaultCount" class="tab-alert">{{ axisFaultCount }}</span></button>
            <button type="button" :class="{ 'is-active': utilityTab === 'manual' }" @click="utilityTab = 'manual'"><AppIcon name="terminal" :size="14" />自定义命令</button>
            <button type="button" :class="{ 'is-active': utilityTab === 'logs' }" @click="utilityTab = 'logs'"><AppIcon name="list" :size="14" />操作记录<span class="log-count">{{ logs.length }}</span></button>
          </nav>
          <span v-if="utilityTab === 'motion'" class="utility-meta">GET /api/getAxisPosition</span>
          <button v-else-if="utilityTab === 'logs' && logs.length" class="text-button" type="button" @click="logs = []">清空记录</button>
          <span v-else class="utility-meta">调试辅助信息</span>
        </header>
        <div v-if="utilityTab === 'motion'" class="motion-content">
          <div class="grip-status">
            <span class="grip-status__icon"><AppIcon :name="gripHasBattery ? 'lock' : 'unlock'" :size="23" /></span>
            <div><span>夹爪电池</span><strong :class="gripHasBattery ? 'tone-primary' : ''">{{ gripHasBattery === null ? '未知' : gripHasBattery ? '已夹取' : '空爪' }}</strong></div>
            <code>isGripHaveBattery</code>
            <button type="button" :disabled="loadingStatus" @click="loadStatus"><AppIcon name="refresh" :size="12" />读取</button>
          </div>
          <div class="battery-area">
            <div class="battery-area__heading"><img :src="batteryIcon" alt="" /><strong>电池槽</strong><span>{{ batterySlots.filter((slot) => slot.exist).length }} / {{ batterySlots.length }} 有电池</span></div>
            <div v-if="batteryPages.length" class="battery-page">
              <article v-for="slot in batteryPages[batteryPage]" :key="slot.num" class="battery-slot" :class="{ 'is-empty': !slot.exist }">
                <img :src="slot.exist ? batteryFullIcon : batteryEmptyIcon" alt="" /><strong>{{ slot.num + 1 }} 号</strong><span :class="slot.exist ? 'tone-success' : 'tone-muted'"><i />{{ slot.exist ? '有' : '空' }}</span>
              </article>
            </div>
            <p v-else class="utility-empty">暂无电池槽数据</p>
            <div v-if="batteryPages.length > 1" class="battery-pager">
              <button type="button" aria-label="上一组电池" :disabled="batteryPage === 0" @click="batteryPage -= 1"><AppIcon name="chevronLeft" :size="13" /></button>
              <span v-for="(_, index) in batteryPages" :key="index" :class="{ 'is-active': batteryPage === index }" />
              <button type="button" aria-label="下一组电池" :disabled="batteryPage >= batteryPages.length - 1" @click="batteryPage += 1"><AppIcon name="chevronRight" :size="13" /></button>
            </div>
          </div>
        </div>
        <div v-else-if="utilityTab === 'axis'" class="axis-content">
          <div class="axis-summary">
            <span class="axis-summary__icon"><AppIcon name="nodes" :size="23" /></span>
            <div><span>轴错误状态</span><strong :class="axisFaultCount ? 'tone-danger' : 'tone-success'">{{ plcErrors === null ? '读取失败' : axisFaultCount ? `${axisFaultCount} 轴异常` : '全部正常' }}</strong></div>
            <code>GET /api/getPlcErr</code><button type="button" :disabled="loadingStatus" @click="loadStatus"><AppIcon name="refresh" :size="12" />刷新</button>
          </div>
          <div v-if="faultAxes.length" class="fault-list"><article v-for="axis in faultAxes" :key="axis.id"><strong>{{ axis.name || `轴 ${axis.id}` }}</strong><span>{{ axisErrors(axis) }}</span></article></div>
          <p v-else-if="plcErrors" class="axis-ok"><AppIcon name="check" :size="14" />{{ plcErrors.length }} 个轴的四类错误码均为 0</p>
          <details class="axis-raw">
            <summary><span><AppIcon name="list" :size="12" />轴坐标原始 JSON</span><AppIcon name="chevronDown" :size="12" /></summary>
            <pre v-if="axisPosition">{{ axisPosition }}</pre><p v-else>{{ axisError || '接口开发当中，暂无可读取数据' }}</p>
          </details>
        </div>
        <form v-else-if="utilityTab === 'manual'" class="manual-content" @submit.prevent="askManual">
          <label><span>调试命令 <code>cmd</code></span><input v-model="manualCmd" class="manual-input" placeholder="例如 armToHome" /></label>
          <label><span>参数 <code>data（JSON 对象）</code></span><textarea v-model="manualData" class="manual-input" spellcheck="false" /></label>
          <div><p>仅用于接口新增命令的手动提交，请核对参数。</p><button class="execute-button" type="submit" :disabled="busy"><AppIcon name="play" :size="12" />提交命令</button></div>
        </form>
        <div v-else class="log-content">
          <p v-if="!logs.length" class="utility-empty"><AppIcon name="list" :size="22" />暂无操作记录，本次会话的下发结果将显示在这里</p>
          <article v-for="log in logs" :key="log.id" class="log-item" :class="`log-item--${log.status}`">
            <i /><div><strong>{{ log.label }}</strong><span><code>{{ log.cmd }}</code>{{ log.message ?? '等待响应' }}</span></div><time>{{ formatLogTime(log.at) }}</time>
          </article>
        </div>
      </section>
    </div>
    <AppConfirm :open="pendingStep !== null || pendingManual" :title="pendingStep?.label ?? '提交自定义命令'" :message="pendingMessage" :detail="pendingDetail" confirm-text="确认下发" danger :busy="busy" @update:open="(value) => !value && closePending()" @confirm="confirmRun" />
  </div>
</template>

<style scoped>
.debug-page { --debug-ink: #1d3158; --debug-text: #4a6394; --debug-muted: #8195b6; --debug-blue: #3979e9; --debug-green: #20ad7d; --debug-orange: #b07814; --debug-red: #dc5961; color: var(--debug-ink); }
.debug-layout { display: grid; grid-template-columns: minmax(0, 1.24fr) minmax(0, 1fr); grid-template-areas: 'status command' 'utility command'; grid-template-rows: auto minmax(0, 1fr); gap: 12px; }
.debug-panel { position: relative; min-width: 0; border: 1px solid rgba(255, 255, 255, 0.96); border-radius: 16px; background: linear-gradient(145deg, rgba(255, 255, 255, 0.86), rgba(231, 242, 255, 0.66)); box-shadow: 0 10px 28px rgba(74, 120, 190, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.9); }
.debug-panel__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 48px; padding: 10px 13px; border-bottom: 1px solid rgba(151, 182, 226, 0.18); }
.panel-heading { display: flex; align-items: center; gap: 8px; min-width: 0; }
.panel-heading > img { width: 32px; height: 32px; flex: 0 0 32px; object-fit: contain; }
.panel-heading h2 { font-size: 15px; font-weight: 750; line-height: 1.35; }
.panel-heading p { margin-top: 2px; color: var(--debug-muted); font-size: 10px; line-height: 1.4; }
.panel-heading code { font-size: 9px; }
.hex-icon { display: grid; place-items: center; width: 29px; height: 31px; flex: 0 0 29px; color: #fff; background: linear-gradient(145deg, #85b5ff, #4f79ee); clip-path: polygon(50% 0, 94% 24%, 94% 76%, 50% 100%, 6% 76%, 6% 24%); }
.refresh-button, .text-button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 27px; padding: 0 9px; border: 1px solid #d9e7fb; border-radius: 8px; background: rgba(255, 255, 255, 0.7); color: var(--debug-text); font-size: 10px; font-weight: 650; white-space: nowrap; cursor: pointer; }
.refresh-button:hover:not(:disabled), .text-button:hover { border-color: #9dbef8; color: var(--debug-blue); }
.safety-panel { grid-area: status; padding-bottom: 10px; }
.status-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 5px; padding: 10px 10px 8px; }
.status-item { display: flex; flex-direction: column; align-items: center; justify-content: center; min-width: 0; min-height: 86px; padding: 6px 3px; border: 1px solid rgba(255, 255, 255, 0.75); border-radius: 11px; background: linear-gradient(160deg, rgba(255, 255, 255, 0.65), rgba(221, 237, 255, 0.38)); text-align: center; }
.status-item__visual, .status-item__icon { display: grid; place-items: center; width: 30px; height: 30px; color: var(--debug-blue); }
.status-item__visual img { width: 30px; height: 30px; object-fit: contain; filter: drop-shadow(0 3px 4px rgba(50, 112, 201, 0.15)); }
.status-item > div { display: flex; flex-direction: column; align-items: center; min-width: 0; }
.status-item > div > span { margin-top: 1px; color: var(--debug-text); font-size: 10px; }
.status-item strong { display: flex; align-items: center; gap: 4px; margin-top: 1px; font-size: 12px; font-weight: 750; white-space: nowrap; }
.status-item strong i, .battery-slot span i { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.status-item code { max-width: 100%; margin-top: 1px; overflow: hidden; color: var(--debug-muted); font-size: 8px; text-overflow: ellipsis; white-space: nowrap; }
.tone-primary { color: var(--debug-blue); }
.tone-success { color: var(--debug-green); }
.tone-warning { color: var(--debug-orange); }
.tone-danger { color: var(--debug-red); }
.tone-muted { color: var(--debug-muted); }
.safety-footer { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin: 0 10px; }
.health-chip, .axis-health { display: inline-flex; align-items: center; gap: 4px; min-height: 25px; padding: 3px 7px; border: 0; border-radius: 7px; background: #e3f6ed; color: var(--debug-green); font-size: 9px; font-weight: 650; white-space: nowrap; }
.health-chip.is-danger, .axis-health.is-danger { background: #ffeaed; color: var(--debug-red); }
.health-chip.is-muted, .axis-health.is-muted { background: #edf2f9; color: var(--debug-muted); }
.axis-health { border: 1px solid transparent; cursor: pointer; }
.axis-health:hover { border-color: currentColor; }
.last-action { display: flex; align-items: baseline; gap: 5px; min-width: 0; margin-left: auto; color: var(--debug-muted); font-size: 9px; }
.last-action strong { max-width: 92px; overflow: hidden; color: var(--debug-text); font-family: var(--mono); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.last-action time { white-space: nowrap; }
.inline-error, .busy-line { display: flex; align-items: center; gap: 5px; margin: 7px 10px 0; color: var(--debug-red); font-size: 10px; }
.busy-line { position: absolute; inset: 48px 0 auto; z-index: 2; justify-content: center; min-height: 30px; margin: 0; background: rgba(235, 244, 255, 0.94); color: var(--debug-blue); }
.command-panel { grid-area: command; display: flex; flex-direction: column; overflow: hidden; }
.count-chip { padding: 4px 8px; border-radius: 7px; background: #e2edff; color: var(--debug-blue); font-size: 10px; font-weight: 700; white-space: nowrap; }
.command-toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; padding: 9px 12px; border-bottom: 1px solid rgba(151, 182, 226, 0.16); }
.command-search { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 120px; height: 30px; padding: 0 8px; border: 1px solid #dbe7fa; border-radius: 8px; background: rgba(255, 255, 255, 0.7); color: var(--debug-muted); }
.command-search:focus-within { border-color: #80aef8; box-shadow: 0 0 0 3px rgba(67, 126, 235, 0.09); }
.command-search input { min-width: 0; width: 100%; border: 0; outline: 0; background: transparent; color: var(--debug-ink); font-size: 11px; }
.command-search input::placeholder { color: #93a6c2; }
.command-search input::-webkit-search-cancel-button { display: none; }
.command-search button { display: grid; place-items: center; padding: 0; border: 0; background: transparent; color: var(--debug-muted); cursor: pointer; }
.filter-tabs { display: flex; gap: 2px; padding: 3px; border-radius: 8px; background: #eaf1fd; }
.filter-tabs button { height: 24px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; color: var(--debug-text); font-size: 10px; font-weight: 600; cursor: pointer; }
.filter-tabs button.is-active { background: #fff; color: var(--debug-blue); box-shadow: 0 2px 6px rgba(73, 116, 184, 0.1); }
.command-tip { display: none; align-items: center; gap: 4px; color: var(--debug-muted); font-size: 9px; }
.command-groups { display: flex; flex: 1; flex-direction: column; min-height: 0; }
.command-sections { flex: 1; min-height: 0; padding: 9px 12px 7px; overflow-y: auto; scrollbar-width: thin; }
.command-section + .command-section { margin-top: 7px; padding-top: 7px; border-top: 1px solid rgba(151, 182, 226, 0.2); }
.section-heading { display: flex; align-items: center; justify-content: space-between; margin-bottom: 5px; color: var(--debug-text); font-size: 10px; font-weight: 700; }
.section-heading > span:last-child { color: var(--debug-muted); font-size: 9px; font-weight: 500; }
.command-group + .command-group { margin-top: 5px; }
.command-group__label { display: flex; align-items: center; gap: 4px; margin-bottom: 4px; color: var(--debug-muted); font-size: 9px; font-weight: 600; }
.command-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px; }
.command-card { display: flex; align-items: center; gap: 6px; min-width: 0; min-height: 43px; padding: 5px 6px; border: 1px solid #e0eafa; border-radius: 9px; background: rgba(255, 255, 255, 0.62); color: var(--debug-text); text-align: left; cursor: pointer; transition: border-color 0.16s ease, background 0.16s ease, box-shadow 0.16s ease; }
.command-card:hover:not(:disabled), .command-card.is-selected { border-color: #85b0f5; background: linear-gradient(140deg, #f7fbff, #e2efff); box-shadow: 0 3px 9px rgba(59, 111, 190, 0.08); }
.command-card.is-selected { box-shadow: inset 2px 0 0 #5088ee, 0 3px 9px rgba(59, 111, 190, 0.08); }
.command-card:disabled { opacity: 0.55; cursor: wait; }
.command-card__icon { display: grid; place-items: center; width: 24px; height: 24px; flex: 0 0 24px; border-radius: 7px; background: #e7f0ff; color: var(--debug-blue); }
.command-card__copy { display: flex; flex: 1; flex-direction: column; gap: 1px; min-width: 0; }
.command-card__copy strong, .command-card__copy code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.command-card__copy strong { color: var(--debug-ink); font-size: 10px; font-weight: 650; line-height: 1.5; }
.command-card__copy code { color: var(--debug-muted); font-size: 8px; line-height: 1.4; }
.precondition-tag { flex: 0 0 auto; padding: 2px 4px; border-radius: 4px; background: #fff2d9; color: var(--debug-orange); font-size: 8px; font-weight: 650; }
.command-card__arrow { display: none; flex: 0 0 auto; color: var(--debug-blue); }
.search-results { padding-top: 11px; }
.search-results .command-group + .command-group { margin-top: 12px; }
.command-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 45px 0; color: var(--debug-muted); font-size: 11px; }
.command-empty button { border: 0; background: transparent; color: var(--debug-blue); font-size: 10px; cursor: pointer; }
.selected-command { display: flex; align-items: center; gap: 9px; margin: 0 12px 11px; padding: 9px 10px; border: 1px solid rgba(138, 179, 241, 0.42); border-radius: 11px; background: linear-gradient(130deg, rgba(236, 245, 255, 0.94), rgba(222, 237, 255, 0.85)); }
.selected-command__icon { display: grid; place-items: center; width: 34px; height: 34px; flex: 0 0 34px; border-radius: 10px; background: #fff; color: var(--debug-blue); box-shadow: 0 4px 10px rgba(54, 110, 196, 0.1); }
.selected-command__copy { flex: 1; min-width: 0; }
.selected-command__copy > div { display: flex; align-items: center; gap: 6px; min-width: 0; }
.selected-command__copy strong { font-size: 11px; white-space: nowrap; }
.selected-command__copy code { overflow: hidden; color: var(--debug-blue); font-size: 9px; text-overflow: ellipsis; white-space: nowrap; }
.selected-command__copy > div > span { flex: 0 0 auto; color: var(--debug-muted); font-family: var(--mono); font-size: 8px; }
.selected-command__copy p { margin-top: 2px; color: var(--debug-text); font-size: 9px; line-height: 1.5; }
.selected-command__copy p:last-child { display: flex; align-items: center; gap: 3px; color: var(--debug-green); }
.selected-command__copy p.has-precondition { color: var(--debug-orange); }
.execute-button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; flex: 0 0 auto; min-height: 33px; padding: 0 12px; border: 1px solid rgba(255, 255, 255, 0.5); border-radius: 999px; background: linear-gradient(135deg, #81aeff, #4f80f3); box-shadow: 0 6px 13px rgba(66, 113, 224, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.4); color: #fff; font-size: 10px; font-weight: 650; white-space: nowrap; cursor: pointer; transition: transform 0.16s ease, box-shadow 0.16s ease; }
.execute-button:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 8px 16px rgba(66, 113, 224, 0.3); }
.execute-button:disabled { opacity: 0.55; cursor: wait; }
.utility-panel { grid-area: utility; display: flex; flex-direction: column; min-height: 176px; overflow: hidden; }
.utility-head { min-height: 43px; padding: 7px 10px; }
.utility-tabs { display: flex; align-items: center; gap: 3px; min-width: 0; }
.utility-tabs button { display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-height: 28px; padding: 0 7px; border: 0; border-radius: 7px; background: transparent; color: var(--debug-text); font-size: 10px; font-weight: 600; white-space: nowrap; cursor: pointer; }
.utility-tabs button.is-active { background: #e4efff; color: var(--debug-blue); }
.utility-tabs button:hover { color: var(--debug-blue); }
.utility-meta { color: var(--debug-muted); font-family: var(--mono); font-size: 8px; white-space: nowrap; }
.tab-alert, .log-count { display: grid; place-items: center; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 7px; background: #dfe9f8; color: var(--debug-text); font-size: 8px; }
.tab-alert { background: #ffeaed; color: var(--debug-red); }
.text-button { min-height: 24px; border-color: transparent; background: transparent; }
.motion-content { display: grid; grid-template-columns: minmax(128px, 0.76fr) minmax(0, 1.5fr); flex: 1; gap: 12px; min-height: 0; padding: 10px 12px; }
.grip-status { display: flex; flex-direction: column; align-items: center; justify-content: center; min-width: 0; border-right: 1px solid rgba(151, 182, 226, 0.2); text-align: center; }
.grip-status__icon, .axis-summary__icon { display: grid; place-items: center; width: 39px; height: 39px; border-radius: 12px; background: radial-gradient(circle at 35% 25%, #f2fcff, #d7eaff); color: var(--debug-blue); box-shadow: 0 5px 12px rgba(49, 109, 197, 0.1); }
.grip-status > div { display: flex; align-items: baseline; gap: 6px; margin-top: 5px; }
.grip-status > div span { color: var(--debug-text); font-size: 10px; }
.grip-status > div strong { font-size: 13px; }
.grip-status > code { margin-top: 2px; color: var(--debug-muted); font-size: 8px; }
.grip-status > button, .axis-summary > button { display: inline-flex; align-items: center; gap: 3px; margin-top: 5px; padding: 2px 6px; border: 0; background: transparent; color: var(--debug-blue); font-size: 9px; cursor: pointer; }
.battery-area { position: relative; min-width: 0; }
.battery-area__heading { display: flex; align-items: center; gap: 5px; }
.battery-area__heading img { width: 20px; height: 20px; object-fit: contain; }
.battery-area__heading strong { font-size: 11px; }
.battery-area__heading > span { margin-left: auto; color: var(--debug-muted); font-size: 9px; }
.battery-page { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 4px; margin-top: 4px; }
.battery-slot { display: flex; flex-direction: column; align-items: center; min-width: 0; padding: 3px 2px; border-radius: 8px; background: rgba(255, 255, 255, 0.4); }
.battery-slot img { width: 26px; height: 39px; object-fit: contain; }
.battery-slot strong { margin-top: 1px; font-size: 9px; white-space: nowrap; }
.battery-slot > span { display: flex; align-items: center; gap: 3px; font-size: 8px; }
.battery-slot.is-empty { opacity: 0.7; }
.battery-pager { display: flex; align-items: center; justify-content: center; gap: 4px; margin-top: 3px; }
.battery-pager button { display: grid; place-items: center; padding: 0; border: 0; background: transparent; color: var(--debug-blue); cursor: pointer; }
.battery-pager button:disabled { opacity: 0.3; }
.battery-pager > span { width: 4px; height: 4px; border-radius: 3px; background: #b9cbe4; }
.battery-pager > span.is-active { width: 11px; background: var(--debug-blue); }
.axis-content, .manual-content, .log-content { flex: 1; min-height: 0; padding: 10px 12px; overflow-y: auto; }
.axis-summary { display: flex; align-items: center; gap: 9px; }
.axis-summary > div { display: flex; flex-direction: column; }
.axis-summary > div span { color: var(--debug-text); font-size: 10px; }
.axis-summary > div strong { font-size: 13px; }
.axis-summary > code { margin-left: auto; color: var(--debug-muted); font-size: 8px; }
.axis-summary > button { margin: 0; }
.axis-ok { display: flex; align-items: center; gap: 5px; margin-top: 10px; color: var(--debug-green); font-size: 10px; }
.fault-list { max-height: 62px; margin-top: 6px; overflow-y: auto; }
.fault-list article { display: flex; gap: 10px; padding: 4px 0; color: var(--debug-red); font-size: 9px; }
.fault-list article strong { flex: 0 0 75px; }
.axis-raw { margin-top: 8px; border: 1px solid rgba(151, 182, 226, 0.2); border-radius: 8px; background: rgba(255, 255, 255, 0.4); }
.axis-raw summary { display: flex; align-items: center; justify-content: space-between; padding: 6px 8px; color: var(--debug-text); font-size: 9px; cursor: pointer; list-style: none; }
.axis-raw summary::-webkit-details-marker { display: none; }
.axis-raw summary > span { display: flex; align-items: center; gap: 4px; }
.axis-raw pre, .axis-raw > p { max-height: 120px; margin: 0; padding: 7px 8px; overflow: auto; border-top: 1px solid rgba(151, 182, 226, 0.2); color: var(--debug-text); font-size: 9px; white-space: pre-wrap; }
.manual-content { display: grid; grid-template-columns: 0.8fr 1fr; gap: 9px; align-content: center; }
.manual-content > label { display: flex; flex-direction: column; gap: 4px; }
.manual-content > label > span { color: var(--debug-text); font-size: 10px; font-weight: 650; }
.manual-content > label > span code { margin-left: 4px; color: var(--debug-muted); font-size: 9px; font-weight: 400; }
.manual-input { width: 100%; min-width: 0; height: 32px; padding: 6px 8px; border: 1px solid #dbe7fa; border-radius: 8px; outline: 0; background: rgba(255, 255, 255, 0.75); color: var(--debug-ink); font-family: var(--mono); font-size: 10px; }
.manual-input:focus { border-color: #80aef8; box-shadow: 0 0 0 3px rgba(67, 126, 235, 0.09); }
textarea.manual-input { height: 62px; resize: vertical; }
.manual-content > div { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.manual-content > div p { color: var(--debug-muted); font-size: 9px; }
.manual-content .execute-button { min-height: 29px; }
.log-content { padding-top: 5px; }
.log-item { display: flex; align-items: center; gap: 7px; padding: 5px 3px; border-bottom: 1px solid rgba(151, 182, 226, 0.15); }
.log-item > i { width: 6px; height: 6px; flex: 0 0 6px; border-radius: 50%; background: var(--debug-orange); }
.log-item--success > i { background: var(--debug-green); }
.log-item--fail > i { background: var(--debug-red); }
.log-item > div { flex: 1; min-width: 0; }
.log-item strong { font-size: 10px; }
.log-item > div > span { display: flex; gap: 8px; margin-top: 1px; color: var(--debug-muted); font-size: 9px; }
.log-item code { color: var(--debug-blue); }
.log-item time { color: var(--debug-muted); font-family: var(--mono); font-size: 9px; }
.utility-empty { display: flex; align-items: center; justify-content: center; gap: 7px; min-height: 70px; color: var(--debug-muted); font-size: 10px; text-align: center; }
@media (min-width: 901px) and (min-height: 650px) { .debug-layout { grid-template-rows: auto minmax(176px, 1fr); min-height: calc(100vh - 240px); } }
@media (max-width: 1300px) and (min-width: 901px) { .utility-meta { display: none; } .motion-content { grid-template-columns: 100px minmax(0, 1fr); gap: 8px; } .battery-page { gap: 1px; } }
@media (max-width: 1020px) { .debug-layout { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'status' 'command' 'utility'; grid-template-rows: auto; } .command-panel { min-height: 570px; } .utility-panel { min-height: 190px; } .status-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); } .utility-meta { display: inline; } .command-tip { display: inline-flex; } }
@media (max-width: 620px) { .status-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } .status-item { min-height: 80px; } .last-action { margin-left: 0; } .command-grid { grid-template-columns: minmax(0, 1fr); } .selected-command { align-items: flex-start; flex-wrap: wrap; } .selected-command .execute-button { margin-left: 43px; } .utility-tabs { flex-wrap: wrap; } .utility-head { align-items: flex-start; } .utility-meta { display: none; } .motion-content { grid-template-columns: 100px minmax(0, 1fr); } .battery-page { grid-template-columns: repeat(3, minmax(0, 1fr)); } .battery-slot img { height: 30px; } .manual-content { grid-template-columns: minmax(0, 1fr); } .manual-content > div { grid-column: auto; } }
</style>
