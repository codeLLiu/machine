<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import AppConfirm from '@/components/AppConfirm.vue'
import AppIcon from '@/components/AppIcon.vue'
import { fetchSystem, reboot, setSystem } from '@/api/endpoints'
import type { SystemInfo } from '@/api/types'
import { useToast } from '@/composables/toast'
import { useNestStore } from '@/stores/nest'

type PendingKind = 'rebootSoft' | 'rebootSys' | null

const toast = useToast()
const nestStore = useNestStore()

const systemInfo = ref<SystemInfo | null>(null)
const loadingSystem = ref(false)
const systemError = ref('')
const reportInterval = ref(30)
const savingSystem = ref(false)
const pending = ref<PendingKind>(null)
const busyConfirm = ref(false)

const online = computed(() => nestStore.mode === 'live')
const deviceId = computed(() => systemInfo.value?.deviceId || '未读取')
const firmwareVersion = computed(() => systemInfo.value?.ver || '未读取')

const confirmMeta = computed(() => {
  switch (pending.value) {
    case 'rebootSoft':
      return {
        title: '重启软件',
        message: '机巢控制软件将重启，期间无法接收指令',
        detail: '重启过程约 10–30 秒，正在播放的视频会中断。',
        confirmText: '确认重启',
        danger: true,
      }
    case 'rebootSys':
      return {
        title: '重启工控机',
        message: '整机操作系统将重启，所有服务停止',
        detail: '这是最高级别的运维操作，请确认现场无人作业。',
        confirmText: '确认重启系统',
        danger: true,
      }
    default:
      return { title: '', message: '', detail: '', confirmText: '确认', danger: false }
  }
})

async function loadSystem(notify = false): Promise<void> {
  loadingSystem.value = true
  systemError.value = ''
  try {
    systemInfo.value = await fetchSystem()
    if (notify) toast.success('系统信息已刷新', systemInfo.value.deviceId || '已读取设备信息')
  } catch (error) {
    systemError.value = error instanceof Error ? error.message : '读取系统信息失败'
    if (notify) toast.apiError('刷新系统信息失败', error)
  } finally {
    loadingSystem.value = false
  }
}

async function handleSaveSystem(): Promise<void> {
  if (reportInterval.value < 5 || reportInterval.value > 3600) {
    toast.warning('上报间隔需在 5–3600 秒之间')
    return
  }
  savingSystem.value = true
  try {
    await setSystem(reportInterval.value)
    toast.success('系统参数已保存', `上报间隔 ${reportInterval.value} 秒`)
  } catch (error) {
    toast.apiError('保存失败', error, '请稍后重试')
  } finally {
    savingSystem.value = false
  }
}

async function confirmRun(): Promise<void> {
  busyConfirm.value = true
  const kind = pending.value
  try {
    if (kind === 'rebootSoft') {
      await reboot(0)
      toast.success('软件重启指令已下发', '设备将短暂离线')
    } else if (kind === 'rebootSys') {
      await reboot(1)
      toast.success('系统重启指令已下发', '设备将离线 1–2 分钟')
    }
  } catch (error) {
    toast.apiError('操作失败', error, '请稍后重试')
  } finally {
    busyConfirm.value = false
    pending.value = null
  }
}

onMounted(() => {
  void loadSystem()
})
</script>

<template>
  <div class="sys">
    <article class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">系统信息</h2>
          <p class="panel__sub">设备身份与当前固件版本</p>
        </div>
        <div class="head-tags">
          <span class="tag" :class="online ? 'tag--success' : 'tag--warning'">
            <span class="dot" :class="online ? 'dot--live' : 'dot--warn'" />
            {{ online ? '设备在线' : '设备离线' }}
          </span>
          <button class="btn btn--sm" type="button" :disabled="loadingSystem" @click="loadSystem(true)">
            <AppIcon name="refresh" :size="13" :class="{ spin: loadingSystem }" />
            刷新
          </button>
        </div>
      </header>

      <div class="panel__body identity">
        <div class="identity__device">
          <span class="identity__icon">
            <AppIcon name="server" :size="22" />
          </span>
          <div class="identity__text">
            <span class="identity__label">机巢设备编号</span>
            <strong class="identity__value mono">{{ deviceId }}</strong>
            <small class="mono">GET /api/getSystem</small>
          </div>
        </div>

        <div class="identity__firmware">
          <div>
            <span class="identity__label">当前固件版本</span>
            <strong class="identity__version mono">{{ firmwareVersion }}</strong>
          </div>
          <RouterLink class="btn btn--primary btn--sm" :to="{ name: 'system-firmware' }">
            <AppIcon name="upload" :size="13" />
            固件升级
          </RouterLink>
        </div>
      </div>

      <p v-if="systemError" class="identity__error" role="status">
        <AppIcon name="alert" :size="13" />
        {{ systemError }}
      </p>
    </article>

    <article class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">系统维护</h2>
          <p class="panel__sub">上报频率与运行控制</p>
        </div>
        <span class="tag tag--muted mono">setSystem / reboot</span>
      </header>

      <div class="panel__body system">
        <div class="system__row">
          <div class="system__info">
            <strong>数据上报间隔</strong>
            <p>传感器与机巢状态定时上传的时间间隔，单位为秒</p>
            <small class="system__hint">接口仅支持写入，不返回当前值；首次进入显示默认 30 秒</small>
          </div>
          <div class="system__control">
            <input
              v-model.number="reportInterval"
              class="input mono system__input"
              type="number"
              min="5"
              max="3600"
            />
            <span class="system__unit">秒</span>
            <button class="btn btn--primary" type="button" :disabled="savingSystem" @click="handleSaveSystem">
              <AppIcon :name="savingSystem ? 'refresh' : 'check'" :size="13" :class="{ spin: savingSystem }" />
              保存
            </button>
          </div>
        </div>

        <div class="system__row">
          <div class="system__info">
            <strong>重启软件</strong>
            <p>仅重启机巢控制软件，操作系统保持运行</p>
          </div>
          <button class="btn" type="button" @click="pending = 'rebootSoft'">
            <AppIcon name="power" :size="13" />
            重启软件
          </button>
        </div>

        <div class="system__row">
          <div class="system__info">
            <strong>PLC 轴错误码</strong>
            <p>轴使能、状态、伺服与伺服轴错误已迁移到独立诊断页</p>
          </div>
          <RouterLink class="btn" :to="{ name: 'debug-errors' }">
            <AppIcon name="alert" :size="13" />
            查看错误码
          </RouterLink>
        </div>

        <div class="system__row system__row--danger">
          <div class="system__info">
            <strong>重启工控机系统</strong>
            <p>重启整机操作系统，所有服务停止，约 1–2 分钟恢复</p>
          </div>
          <button class="btn btn--danger" type="button" @click="pending = 'rebootSys'">
            <AppIcon name="power" :size="13" />
            重启系统
          </button>
        </div>
      </div>
    </article>

    <AppConfirm
      :open="pending !== null"
      :title="confirmMeta.title"
      :message="confirmMeta.message"
      :detail="confirmMeta.detail"
      :confirm-text="confirmMeta.confirmText"
      :danger="confirmMeta.danger"
      :busy="busyConfirm"
      @update:open="(value) => !value && (pending = null)"
      @confirm="confirmRun"
    />
  </div>
</template>

<style scoped>
.sys {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.head-tags {
  display: flex;
  align-items: center;
  gap: 8px;
}

.identity {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 22px;
}

.identity__device {
  display: flex;
  align-items: center;
  gap: 14px;
  min-width: 0;
}

.identity__icon {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  flex: 0 0 46px;
  border-radius: 13px;
  color: var(--primary);
  background: var(--primary-weak);
  border: 1px solid color-mix(in srgb, var(--primary) 16%, transparent);
}

.identity__text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.identity__label {
  font-size: var(--fs-xs);
  color: var(--text-3);
}

.identity__value {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-md);
  font-weight: 750;
  color: var(--text);
}

.identity__text small {
  color: var(--text-4);
  font-size: 10px;
}

.identity__firmware {
  display: flex;
  align-items: center;
  gap: 18px;
  padding-left: 22px;
  border-left: 1px solid var(--border);
}

.identity__firmware > div {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.identity__version {
  font-size: var(--fs-xl);
  font-weight: 800;
  line-height: 1.2;
  color: var(--text);
}

.identity__error {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0 22px 16px;
  padding: 9px 11px;
  border-radius: var(--radius-sm);
  color: var(--warning);
  background: var(--warning-weak);
  font-size: var(--fs-xs);
}

.system {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.system__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 0;
  border-bottom: 1px solid var(--border);
}

.system__row:last-child {
  border-bottom: none;
}

.system__info strong {
  font-size: var(--fs-sm);
  font-weight: 600;
  color: var(--text);
}

.system__info p {
  font-size: var(--fs-xs);
  color: var(--text-3);
  margin-top: 2px;
}

.system__hint {
  display: block;
  margin-top: 4px;
  color: var(--text-4);
  font-size: 10px;
}

.system__control {
  display: flex;
  align-items: center;
  gap: 8px;
}

.system__input {
  width: 84px;
}

.system__unit {
  font-size: var(--fs-xs);
  color: var(--text-4);
}

.system__row--danger {
  margin: 0 -16px -16px;
  padding: 14px 16px;
  background: var(--danger-weak);
  border-top: 1px solid color-mix(in srgb, var(--danger) 22%, transparent);
  border-bottom: none;
  border-radius: 0 0 var(--radius-lg) var(--radius-lg);
}

@media (max-width: 760px) {
  .identity {
    align-items: flex-start;
    flex-direction: column;
    gap: 16px;
  }

  .identity__firmware {
    width: 100%;
    justify-content: space-between;
    padding: 16px 0 0;
    border-top: 1px solid var(--border);
    border-left: 0;
  }
}
</style>
