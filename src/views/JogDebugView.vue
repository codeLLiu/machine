<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import AppConfirm from '@/components/AppConfirm.vue'
import AppIcon from '@/components/AppIcon.vue'
import { fetchAxisPosition, fetchRunStatus, jobDebug } from '@/api/endpoints'
import type { RunStatus } from '@/api/types'
import { useToast } from '@/composables/toast'

interface JogLog {
  id: number
  label: string
  at: number
  status: 'running' | 'success' | 'fail'
  message?: string
}

const toast = useToast()
const busy = ref(false)
const loadingStatus = ref(false)
const confirmOpen = ref(false)
const runStatus = ref<RunStatus | null>(null)
const axisPosition = ref('')
const gripHasBattery = ref<boolean | null>(null)
const statusError = ref('')
const logs = ref<JogLog[]>([])
let logSeed = 0

const statusItems = computed(() => {
  const liftTextMap: Record<number, string> = {
    10: '已降落',
    11: '升起中',
    20: '已升起',
    21: '下降中',
  }
  const batteryText = runStatus.value?.battery?.length
    ? runStatus.value.battery.map((item) => item.exist ? `${item.num + 1}有` : `${item.num + 1}空`).join(' / ')
    : '—'

  return [
    { label: '无人机在舱', value: runStatus.value ? (runStatus.value.haveUav ? '有' : '无') : '—' },
    { label: '停机坪', value: runStatus.value ? (liftTextMap[runStatus.value.lift] ?? '未知') : '—' },
    { label: '夹爪电池', value: gripHasBattery.value === null ? '未知' : gripHasBattery.value ? '已夹取' : '空爪' },
    { label: '电池槽', value: batteryText },
  ]
})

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

function appendLog(label: string, status: JogLog['status'], message?: string): void {
  logs.value.unshift({ id: ++logSeed, label, at: Date.now(), status, message })
  if (logs.value.length > 60) logs.value.pop()
}

async function loadStatus(): Promise<void> {
  loadingStatus.value = true
  statusError.value = ''
  try {
    runStatus.value = await fetchRunStatus()
    const axisPayload = await fetchAxisPosition()
    axisPosition.value = JSON.stringify(axisPayload, null, 2)
    gripHasBattery.value = findBooleanKey(axisPayload, 'isGripHaveBattery')
  } catch (error) {
    statusError.value = error instanceof Error ? error.message : '请检查设备连接'
    toast.apiError('读取状态失败', error, statusError.value)
  } finally {
    loadingStatus.value = false
  }
}

async function runJog(): Promise<void> {
  confirmOpen.value = false
  busy.value = true
  appendLog('执行点动接口', 'running')
  try {
    const response = await jobDebug()
    appendLog('执行点动接口', 'success', response.msg || '请求已提交')
    toast.success('点动调试已下发', response.msg || '接口返回成功')
  } catch (error) {
    const message = error instanceof Error ? error.message : '请检查设备连接'
    appendLog('执行点动接口', 'fail', message)
    toast.apiError('调试请求失败', error, message)
  } finally {
    busy.value = false
  }
}

function formatTime(at: number): string {
  return new Date(at).toLocaleTimeString('zh-CN', { hour12: false })
}

onMounted(() => {
  void loadStatus()
})
</script>

<template>
  <div class="page">
    <section class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">点动调试状态</h2>
          <p class="panel__sub">运行状态来自 /api/getRunStatus，夹爪电池按 isGripHaveBattery 间接判断</p>
        </div>
        <button class="btn btn--sm btn--ghost" type="button" :disabled="loadingStatus" @click="loadStatus">
          <AppIcon :name="loadingStatus ? 'refresh' : 'target'" :size="13" :class="{ spin: loadingStatus }" />
          刷新状态
        </button>
      </header>
      <div class="panel__body">
        <div class="status-strip">
          <div v-for="item in statusItems" :key="item.label" class="status-cell">
            <span>{{ item.label }}</span>
            <strong>{{ item.value }}</strong>
          </div>
        </div>
        <p v-if="statusError" class="status-error">{{ statusError }}</p>
      </div>
    </section>

    <section class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">点动控制</h2>
          <p class="panel__sub">POST /api/jobDebug · 当前按文档提交空对象</p>
        </div>
        <span class="tag tag--warning">待补充参数</span>
      </header>
      <div class="panel__body job">
        <div class="job__copy">
          <p>接口文档尚未定义点动方向、目标轴、速度或停止命令；当前仅发送 {} 请求，等待接口补充后再扩展。</p>
          <p>执行前请确认机构周边无人、夹爪与电池状态安全。</p>
        </div>
        <button class="btn btn--danger" type="button" :disabled="busy" @click="confirmOpen = true">
          <AppIcon name="move" :size="14" /> 执行点动接口
        </button>
      </div>
    </section>

    <section class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">轴坐标</h2>
          <p class="panel__sub">GET /api/getAxisPosition · 接口开发当中</p>
        </div>
        <button class="btn btn--sm btn--ghost" type="button" :disabled="loadingStatus" @click="loadStatus">
          <AppIcon :name="loadingStatus ? 'refresh' : 'target'" :size="13" :class="{ spin: loadingStatus }" />
          读取坐标
        </button>
      </header>
      <pre v-if="axisPosition" class="response mono">{{ axisPosition }}</pre>
      <p v-else class="response developing">接口开发当中，暂无可读取数据</p>
    </section>

    <section class="panel log">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">本次会话操作记录</h2>
          <p class="panel__sub">已记录 {{ logs.length }} 条下发结果</p>
        </div>
        <button v-if="logs.length" class="btn btn--sm btn--ghost" type="button" @click="logs = []">
          清空记录
        </button>
      </header>
      <div class="log__list">
        <div v-if="!logs.length" class="empty">暂无操作记录</div>
        <div v-for="log in logs" :key="log.id" class="log__item" :class="`log__item--${log.status}`">
          <span class="log__dot" />
          <div class="log__body">
            <div class="log__head">
              <strong>{{ log.label }}</strong>
              <span class="log__time mono">{{ formatTime(log.at) }}</span>
            </div>
            <p class="log__meta">{{ log.message ?? '等待响应' }}</p>
          </div>
        </div>
      </div>
    </section>

    <AppConfirm
      :open="confirmOpen"
      title="执行点动调试"
      message="将按当前接口约定提交空对象到 /api/jobDebug。"
      detail="接口文档尚未定义点动方向、目标轴或停止方式；请确认现场安全后再继续。"
      confirm-text="确认下发"
      danger
      :busy="busy"
      @update:open="(value) => confirmOpen = value"
      @confirm="runJog"
    />
  </div>
</template>

<style scoped>
.page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.status-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.status-cell {
  min-width: 0;
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface-2);
}

.status-cell span {
  display: block;
  color: var(--text-3);
  font-size: var(--fs-xs);
}

.status-cell strong {
  margin-top: 4px;
  color: var(--text);
  font-size: var(--fs-sm);
}

.status-error {
  margin-top: 10px;
  color: var(--danger);
  font-size: var(--fs-xs);
}

.job {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.job__copy p {
  margin: 0;
  color: var(--text-3);
  font-size: var(--fs-sm);
  line-height: 1.7;
}

.job__copy p + p {
  margin-top: 6px;
  color: var(--warning);
}

.response {
  max-height: 300px;
  overflow: auto;
  margin: 0;
  padding: 14px 16px;
  color: var(--text-2);
  font-size: var(--fs-xs);
  white-space: pre-wrap;
}

.response.developing {
  color: var(--text-3);
  background: var(--surface-2);
}

.log__list {
  max-height: 300px;
  overflow-y: auto;
  padding: 6px 14px 14px;
}

.empty {
  padding: 28px 10px;
  color: var(--text-4);
  text-align: center;
  font-size: var(--fs-sm);
}

.log__item {
  display: flex;
  gap: 10px;
  padding: 9px 10px;
  border-radius: var(--radius-sm);
}

.log__item:hover {
  background: var(--surface-2);
}

.log__dot {
  width: 7px;
  height: 7px;
  margin-top: 6px;
  border-radius: 50%;
  background: var(--warning);
}

.log__item--success .log__dot { background: var(--success); }
.log__item--fail .log__dot { background: var(--danger); }

.log__body { flex: 1; min-width: 0; }
.log__head { display: flex; justify-content: space-between; gap: 10px; }
.log__head strong { color: var(--text); font-size: var(--fs-sm); font-weight: 550; }
.log__time { color: var(--text-4); font-size: var(--fs-xs); }
.log__meta { margin-top: 3px; color: var(--text-3); font-size: var(--fs-xs); }

@media (max-width: 760px) {
  .status-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .job { align-items: flex-start; flex-direction: column; }
}
</style>
