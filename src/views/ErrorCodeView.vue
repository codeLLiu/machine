<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import AppConfirm from '@/components/AppConfirm.vue'
import AppIcon from '@/components/AppIcon.vue'
import { clearPlcErrors, fetchPlcErrors } from '@/api/endpoints'
import type { AxisError } from '@/api/types'
import { useToast } from '@/composables/toast'
import { useNestStore } from '@/stores/nest'

/** 错误码定时读取间隔（毫秒） */
const POLL_INTERVAL = 2000

type ErrorCodeKey = 'axisPowerErr' | 'axisStatusErr' | 'servoErrorErr' | 'servoAxisErr'

const CODE_COLUMNS: Array<{ key: ErrorCodeKey; label: string }> = [
  { key: 'axisPowerErr', label: '轴使能错误' },
  { key: 'axisStatusErr', label: '轴状态错误' },
  { key: 'servoErrorErr', label: '伺服错误' },
  { key: 'servoAxisErr', label: '伺服轴错误' },
]

interface ErrorRow {
  id: number
  name: string
  codes: string[]
  failedCodes: string[]
  failed: boolean
}

const toast = useToast()
const nestStore = useNestStore()

const rows = ref<ErrorRow[]>([])
const autoRefresh = ref(true)
const onlyFault = ref(false)
const loading = ref(true)
const refreshing = ref(false)
const clearing = ref(false)
const confirmOpen = ref(false)
const lastUpdated = ref(0)
const loadFailed = ref('')

let timer = 0
let inFlight = false

function toCode(value: unknown): string {
  if (value === undefined || value === null || value === '') return '0'
  return String(value)
}

function normalize(list: AxisError[]): ErrorRow[] {
  return list.map((axis) => {
    const codes = CODE_COLUMNS.map((column) => toCode(axis[column.key]))
    const failedCodes = codes.filter((code) => code !== '0')
    return {
      id: Number(axis.id),
      name: axis.name || `轴 ${axis.id}`,
      codes,
      failedCodes,
      failed: failedCodes.length > 0,
    }
  })
}

const faultRows = computed(() => rows.value.filter((row) => row.failed))
const visibleRows = computed(() => (onlyFault.value ? faultRows.value : rows.value))
const faultCodeCount = computed(() =>
  faultRows.value.reduce((total, row) => total + row.failedCodes.length, 0),
)
const updatedText = computed(() =>
  lastUpdated.value
    ? new Date(lastUpdated.value).toLocaleTimeString('zh-CN', { hour12: false })
    : '--:--:--',
)

async function load(notify = false): Promise<void> {
  if (inFlight) return
  /* 后台标签页不请求，回到前台后下一轮定时器立即补齐 */
  if (!notify && document.visibilityState === 'hidden') return
  inFlight = true
  if (notify) refreshing.value = true
  try {
    const list = await fetchPlcErrors()
    rows.value = normalize(list)
    nestStore.setPlcErrors(list)
    lastUpdated.value = Date.now()
    loadFailed.value = ''
    if (notify) toast.success('错误码已刷新', `共 ${list.length} 个轴`)
  } catch (error) {
    loadFailed.value = error instanceof Error ? error.message : '读取错误码失败'
    if (notify) toast.apiError('读取错误码失败', error)
  } finally {
    inFlight = false
    loading.value = false
    if (notify) refreshing.value = false
  }
}

function startTimer(): void {
  if (timer) return
  timer = window.setInterval(() => {
    if (autoRefresh.value) void load()
  }, POLL_INTERVAL)
}

function stopTimer(): void {
  if (timer) window.clearInterval(timer)
  timer = 0
}

function onAutoRefreshChange(): void {
  if (autoRefresh.value) {
    void load()
    startTimer()
  } else {
    stopTimer()
  }
}

function onVisibilityChange(): void {
  if (document.visibilityState === 'visible' && autoRefresh.value) void load()
}

async function handleClear(): Promise<void> {
  clearing.value = true
  try {
    /* 接口文档约定：传空数组即清除全部 10 个轴的错误码 */
    await clearPlcErrors([])
    toast.success('清除指令已下发', '正在重新读取各轴错误码')
  } catch (error) {
    toast.apiError('清除错误码失败', error)
  } finally {
    clearing.value = false
    confirmOpen.value = false
    await load()
  }
}

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibilityChange)
  void load()
  startTimer()
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  stopTimer()
})
</script>

<template>
  <div class="errors-page">
    <article class="panel">
      <header class="panel__head errors-head">
        <div>
          <h2 class="panel__title">PLC 轴错误码</h2>
          <p class="panel__sub">每 2 秒读取 /api/getPlcErr · 错误码为 0 表示正常</p>
        </div>

        <div class="errors-head__actions">
          <span class="tag" :class="loadFailed ? 'tag--warning' : 'tag--success'">
            <span class="dot" :class="loadFailed ? 'dot--err' : 'dot--live'" />
            {{ loadFailed ? '接口离线' : '实时读取' }}
          </span>
          <span class="tag tag--muted mono">更新 {{ updatedText }}</span>
          <label class="errors-check">
            <input v-model="autoRefresh" type="checkbox" @change="onAutoRefreshChange" />
            自动刷新 2s
          </label>
          <label class="errors-check">
            <input v-model="onlyFault" type="checkbox" />
            仅看异常
          </label>
          <button class="btn btn--sm" type="button" :disabled="refreshing" @click="load(true)">
            <AppIcon name="refresh" :size="13" :class="{ spin: refreshing }" />
            刷新
          </button>
          <button
            class="btn btn--sm btn--danger"
            type="button"
            :disabled="clearing"
            @click="confirmOpen = true"
          >
            <AppIcon name="trash" :size="13" />
            清除错误码
          </button>
        </div>
      </header>

      <div class="errors-stats">
        <div class="errors-stat">
          <span class="errors-stat__label">轴总数</span>
          <strong class="errors-stat__value mono">{{ rows.length }}</strong>
        </div>
        <div class="errors-stat">
          <span class="errors-stat__label">异常轴</span>
          <strong class="errors-stat__value mono" :class="{ 'is-bad': faultRows.length }">
            {{ faultRows.length }}
          </strong>
        </div>
        <div class="errors-stat">
          <span class="errors-stat__label">错误码数量</span>
          <strong class="errors-stat__value mono" :class="{ 'is-bad': faultCodeCount }">
            {{ faultCodeCount }}
          </strong>
        </div>
        <div class="errors-stat">
          <span class="errors-stat__label">最近更新</span>
          <strong class="errors-stat__value mono">{{ updatedText }}</strong>
        </div>
      </div>

      <p v-if="loadFailed" class="errors-hint">
        <AppIcon name="alert" :size="13" />
        读取失败：{{ loadFailed }}，定时器会每 2 秒自动重试。
      </p>

      <div class="errors-table-wrap">
        <table class="table errors-table">
          <thead>
            <tr>
              <th>轴号</th>
              <th>轴名称</th>
              <th v-for="column in CODE_COLUMNS" :key="column.key">{{ column.label }}</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in visibleRows" :key="row.id">
              <td class="mono dim">{{ String(row.id).padStart(2, '0') }}</td>
              <td>{{ row.name }}</td>
              <td
                v-for="(code, index) in row.codes"
                :key="index"
                class="mono"
                :class="{ 'is-bad': code !== '0' }"
              >
                {{ code }}
              </td>
              <td>
                <span class="tag" :class="row.failed ? 'tag--danger' : 'tag--success'">
                  {{ row.failed ? '异常' : '正常' }}
                </span>
              </td>
            </tr>
          </tbody>
        </table>

        <p v-if="!visibleRows.length" class="errors-empty">
          {{
            loading
              ? '正在读取错误码…'
              : onlyFault
                ? '当前没有异常轴，全部错误码为 0'
                : '接口未返回错误码数据'
          }}
        </p>
      </div>
    </article>

    <AppConfirm
      v-model:open="confirmOpen"
      title="清除错误码"
      message="将向 PLC 下发清除指令，全部 10 个轴的错误码会被重置。"
      detail="POST /api/clearPlcErr · 请求体 []（清除全部轴）；请先确认机构已排除故障。"
      confirm-text="一键清除"
      danger
      :busy="clearing"
      @confirm="handleClear"
    />
  </div>
</template>

<style scoped>
.errors-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.errors-head {
  align-items: flex-end;
  flex-wrap: wrap;
}

.errors-head__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.errors-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--fs-xs);
  color: var(--text-2);
  cursor: pointer;
  user-select: none;
}

.errors-check input {
  accent-color: var(--primary);
}

.errors-stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  padding: 14px 20px 0;
}

.errors-stat {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--surface-2);
  border: 1px solid var(--border);
}

.errors-stat__label {
  font-size: var(--fs-xs);
  color: var(--text-3);
}

.errors-stat__value {
  font-size: var(--fs-lg);
  font-weight: 700;
  color: var(--text);
}

.errors-stat__value.is-bad {
  color: var(--danger);
}

.errors-hint {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 12px 20px 0;
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  background: var(--warning-weak);
  color: var(--warning);
  font-size: var(--fs-xs);
}

.errors-table-wrap {
  padding: 14px 14px 16px;
  overflow-x: auto;
}

.errors-table th,
.errors-table td {
  white-space: nowrap;
}

.dim {
  color: var(--text-4);
}

.is-bad {
  color: var(--danger);
  font-weight: 600;
}

.errors-empty {
  padding: 26px 8px;
  text-align: center;
  font-size: var(--fs-sm);
  color: var(--text-3);
}

@media (max-width: 900px) {
  .errors-stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .errors-head {
    align-items: flex-start;
  }
}

@media (max-width: 560px) {
  .errors-stats {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
