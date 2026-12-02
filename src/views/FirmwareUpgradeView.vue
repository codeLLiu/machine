<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import AppIcon from '@/components/AppIcon.vue'
import { fetchSystem } from '@/api/endpoints'
import type { SystemInfo } from '@/api/types'
import { useToast } from '@/composables/toast'
import { useNestStore } from '@/stores/nest'

type CheckState = 'pass' | 'warn' | 'fail'

interface PreflightItem {
  key: string
  label: string
  detail: string
  state: CheckState
}

const MAX_FILE_SIZE = 256 * 1024 * 1024
const ALLOWED_EXTENSIONS = ['bin', 'img', 'fw', 'pkg', 'zip', 'tar', 'gz']

const toast = useToast()
const nestStore = useNestStore()

const systemInfo = ref<SystemInfo | null>(null)
const loadingSystem = ref(false)
const systemError = ref('')
const loadedAt = ref(0)
const fileInput = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const fileError = ref('')
const dragActive = ref(false)
const computingDigest = ref(false)
const checksum = ref('')
const checksumNote = ref('')

const online = computed(() => nestStore.mode === 'live')
const deviceId = computed(() => systemInfo.value?.deviceId || '未读取')
const currentVersion = computed(() => systemInfo.value?.ver || '未读取')
const busy = computed(() => loadingSystem.value || computingDigest.value)

const faultAxisCount = computed(() => {
  const axes = Array.isArray(nestStore.plcErrors) ? nestStore.plcErrors : []
  return axes.filter((axis) =>
    [axis.axisPowerErr, axis.axisStatusErr, axis.servoErrorErr, axis.servoAxisErr].some(
      (code) => code && code !== '0',
    ),
  ).length
})

const preflight = computed<PreflightItem[]>(() => {
  const workStatus = nestStore.runStatus?.workStatus
  const workDetail =
    workStatus === 0
      ? '设备处于空闲待命状态'
      : workStatus === 1
        ? '设备正在执行任务，升级会造成中断'
        : workStatus === 2
          ? '设备处于故障状态，请先排除故障'
          : '尚未读取到运行状态'

  return [
    {
      key: 'online',
      label: '设备连接',
      detail: online.value ? '设备 API 连接正常' : '设备离线，无法保障升级过程',
      state: online.value ? 'pass' : 'fail',
    },
    {
      key: 'idle',
      label: '运行状态',
      detail: workDetail,
      state: workStatus === 0 ? 'pass' : workStatus === 1 || workStatus === 2 ? 'fail' : 'warn',
    },
    {
      key: 'alarm',
      label: '轴错误码',
      detail: faultAxisCount.value ? `检测到 ${faultAxisCount.value} 个异常轴` : 'PLC 轴错误码全部为 0',
      state: faultAxisCount.value ? 'fail' : 'pass',
    },
    {
      key: 'version',
      label: '当前版本',
      detail: systemInfo.value?.ver ? `已读取 ${systemInfo.value.ver}` : '未能读取固件版本',
      state: systemInfo.value?.ver ? 'pass' : 'warn',
    },
    {
      key: 'package',
      label: '升级包',
      detail: selectedFile.value
        ? computingDigest.value
          ? '正在计算本地校验值'
          : selectedFile.value.name
        : '尚未选择升级包',
      state: selectedFile.value && !computingDigest.value ? 'pass' : 'warn',
    },
  ]
})

const passedCount = computed(
  () => preflight.value.filter((item) => item.state === 'pass').length,
)
const blockingCount = computed(
  () => preflight.value.filter((item) => item.state === 'fail').length,
)
const preflightTone = computed(() => {
  if (blockingCount.value) return 'danger'
  if (preflight.value.some((item) => item.state === 'warn')) return 'warning'
  return 'success'
})
const preflightText = computed(() => {
  if (blockingCount.value) return `${blockingCount.value} 项阻塞`
  if (passedCount.value === preflight.value.length) return '全部就绪'
  return '待完善'
})

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.')
  return index >= 0 ? name.slice(index + 1).toLowerCase() : ''
}

function validateFile(file: File): string {
  if (!file.size) return '升级包为空文件，请重新选择'
  if (file.size > MAX_FILE_SIZE) return '升级包不能超过 256 MB'
  if (!ALLOWED_EXTENSIONS.includes(extensionOf(file.name))) {
    return `不支持的升级包格式，仅支持 ${ALLOWED_EXTENSIONS.map((ext) => `.${ext}`).join(' / ')}`
  }
  return ''
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / 1024 / 1024).toFixed(1)} MB`
}

function formatTime(value: number): string {
  if (!value) return '尚未读取'
  return new Date(value).toLocaleTimeString('zh-CN', { hour12: false })
}

function checkIcon(state: CheckState): string {
  if (state === 'pass') return 'check'
  if (state === 'warn') return 'alert'
  return 'close'
}

async function digestFile(file: File): Promise<void> {
  checksum.value = ''
  checksumNote.value = ''
  if (!window.crypto?.subtle) {
    checksumNote.value = '当前浏览器环境不支持本地 SHA-256 校验'
    return
  }
  computingDigest.value = true
  try {
    const buffer = await file.arrayBuffer()
    const hash = await window.crypto.subtle.digest('SHA-256', buffer)
    checksum.value = Array.from(new Uint8Array(hash))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    checksumNote.value = '升级包校验值计算失败，不影响选择文件'
  } finally {
    computingDigest.value = false
  }
}

async function setFile(file: File): Promise<void> {
  const issue = validateFile(file)
  fileError.value = issue
  selectedFile.value = issue ? null : file
  checksum.value = ''
  checksumNote.value = ''
  if (!issue) await digestFile(file)
}

function chooseFile(): void {
  if (computingDigest.value) return
  fileInput.value?.click()
}

function onFileChange(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) void setFile(file)
  input.value = ''
}

function onDrop(event: DragEvent): void {
  dragActive.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) void setFile(file)
}

function clearFile(): void {
  selectedFile.value = null
  fileError.value = ''
  checksum.value = ''
  checksumNote.value = ''
}

async function refreshSystem(notify = false): Promise<void> {
  loadingSystem.value = true
  systemError.value = ''
  try {
    systemInfo.value = await fetchSystem()
    loadedAt.value = Date.now()
    if (notify) {
      toast.success('版本信息已刷新', systemInfo.value.ver || '已读取设备信息')
    }
  } catch (error) {
    systemError.value = error instanceof Error ? error.message : '读取系统信息失败'
    if (notify) toast.apiError('刷新版本信息失败', error)
  } finally {
    loadingSystem.value = false
  }
}

function requestUpgrade(): void {
  toast.warning(
    '升级接口尚未开放',
    '当前版本可完成升级包与前置条件预检，设备端接口接入后才能下发升级。',
  )
}

onMounted(() => {
  void refreshSystem()
})
</script>

<template>
  <div class="fw">
    <article class="panel fw-overview">
      <div class="fw-overview__identity">
        <span class="fw-overview__icon">
          <AppIcon name="cpu" :size="24" />
        </span>
        <div>
          <span class="fw-kicker">机巢控制固件</span>
          <div class="fw-version">
            <strong class="mono">{{ currentVersion }}</strong>
            <span class="tag" :class="online ? 'tag--success' : 'tag--warning'">
              <span class="dot" :class="online ? 'dot--live' : 'dot--warn'" />
              {{ online ? '设备在线' : '设备离线' }}
            </span>
          </div>
          <p class="fw-device mono">{{ deviceId }}</p>
        </div>
      </div>

      <div class="fw-overview__meta">
        <div class="fw-meta">
          <span>运行状态</span>
          <strong>{{ nestStore.workStatusText }}</strong>
        </div>
        <div class="fw-meta">
          <span>版本读取</span>
          <strong class="mono">{{ formatTime(loadedAt) }}</strong>
        </div>
        <div class="fw-meta">
          <span>升级通道</span>
          <strong class="is-warning">接口待接入</strong>
        </div>
        <button class="btn btn--sm" type="button" :disabled="busy" @click="refreshSystem(true)">
          <AppIcon name="refresh" :size="13" :class="{ spin: loadingSystem }" />
          刷新版本
        </button>
      </div>
    </article>

    <p v-if="systemError" class="fw-banner" role="status">
      <AppIcon name="alert" :size="14" />
      {{ systemError }}
    </p>

    <div class="fw-grid">
      <article class="panel fw-package">
        <header class="panel__head">
          <div>
            <h2 class="panel__title">选择升级包</h2>
            <p class="panel__sub">
              支持 {{ ALLOWED_EXTENSIONS.map((ext) => ext.toUpperCase()).join(' / ') }}，最大 256 MB
            </p>
          </div>
          <span class="tag tag--muted">本地预检</span>
        </header>

        <div class="panel__body">
          <div
            class="dropzone"
            :class="{ 'is-drag': dragActive, 'has-file': selectedFile }"
            role="button"
            tabindex="0"
            @click="chooseFile"
            @keydown.enter.prevent="chooseFile"
            @keydown.space.prevent="chooseFile"
            @dragenter.prevent="dragActive = true"
            @dragover.prevent="dragActive = true"
            @dragleave.prevent="dragActive = false"
            @drop.prevent="onDrop"
          >
            <input
              ref="fileInput"
              class="dropzone__input"
              type="file"
              :accept="ALLOWED_EXTENSIONS.map((ext) => `.${ext}`).join(',')"
              @change="onFileChange"
            />
            <span class="dropzone__icon">
              <AppIcon :name="selectedFile ? 'check' : 'upload'" :size="24" />
            </span>
            <strong>{{ selectedFile ? '已选择升级包' : '拖拽固件到此，或点击选择' }}</strong>
            <small>
              {{
                selectedFile
                  ? '可重新点击替换；升级前请核对设备编号与版本'
                  : '升级包只在浏览器本地预检，不会自动上传'
              }}
            </small>
          </div>

          <p v-if="fileError" class="file-error" role="alert">
            <AppIcon name="alert" :size="13" />
            {{ fileError }}
          </p>

          <div v-if="selectedFile" class="file-card">
            <div class="file-card__main">
              <span class="file-card__icon">
                <AppIcon name="layers" :size="18" />
              </span>
              <div class="file-card__text">
                <strong>{{ selectedFile.name }}</strong>
                <small>{{ formatBytes(selectedFile.size) }} · {{ selectedFile.type || '未知类型' }}</small>
              </div>
              <button class="btn btn--sm btn--ghost" type="button" @click.stop="clearFile">
                <AppIcon name="trash" :size="13" />
                移除
              </button>
            </div>

            <div class="hash">
              <span>SHA-256</span>
              <code v-if="computingDigest">正在计算…</code>
              <code v-else-if="checksum">{{ checksum }}</code>
              <code v-else>{{ checksumNote || '未计算' }}</code>
            </div>
          </div>

          <div class="package-tips">
            <p><AppIcon name="info" :size="14" /> 升级前建议先备份当前固件版本，并确保现场无作业任务。</p>
            <p><AppIcon name="shield" :size="14" /> 仅使用设备厂商签发的升级包，避免中断后无法回滚。</p>
          </div>
        </div>
      </article>

      <aside class="fw-side">
        <article class="panel">
          <header class="panel__head">
            <div>
              <h2 class="panel__title">升级前置检查</h2>
              <p class="panel__sub">设备状态与升级包完整性</p>
            </div>
            <span class="tag" :class="`tag--${preflightTone}`">{{ preflightText }}</span>
          </header>

          <ul class="preflight">
            <li v-for="item in preflight" :key="item.key" class="preflight__item">
              <span class="preflight__icon" :class="`is-${item.state}`">
                <AppIcon :name="checkIcon(item.state)" :size="13" />
              </span>
              <span class="preflight__text">
                <strong>{{ item.label }}</strong>
                <small>{{ item.detail }}</small>
              </span>
            </li>
          </ul>
        </article>

        <article class="panel fw-execute">
          <header class="panel__head">
            <div>
              <h2 class="panel__title">执行升级</h2>
              <p class="panel__sub">设备端接口接入后开放</p>
            </div>
            <span class="tag tag--warning">接口待接入</span>
          </header>
          <div class="panel__body">
            <div class="execute-state">
              <span class="execute-state__icon">
                <AppIcon name="shield" :size="18" />
              </span>
              <div>
                <strong>当前版本仅支持升级预检</strong>
                <p>
                  设备端尚未开放固件上传与升级下发接口，页面先完成选包、校验和设备状态检查，
                  避免接口接入后遗漏操作前确认。
                </p>
              </div>
            </div>
            <button
              class="btn btn--primary btn--block"
              type="button"
              :disabled="busy || blockingCount > 0 || !selectedFile"
              @click="requestUpgrade"
            >
              <AppIcon name="upload" :size="14" />
              开始升级
            </button>
            <p class="execute-note">
              需后端补充固件上传、升级进度与结果回读接口；当前不会向设备写入任何数据。
            </p>
          </div>
        </article>
      </aside>
    </div>

    <article class="panel">
      <header class="panel__head">
        <div>
          <h2 class="panel__title">升级流程</h2>
          <p class="panel__sub">正式接口接入后按以下顺序执行</p>
        </div>
      </header>
      <ol class="flow">
        <li>
          <span class="flow__num mono">01</span>
          <div>
            <strong>选择升级包</strong>
            <p>在本地核对文件名、大小与 SHA-256 校验值。</p>
          </div>
        </li>
        <li>
          <span class="flow__num mono">02</span>
          <div>
            <strong>前置检查</strong>
            <p>确认设备在线、空闲、无轴错误且版本信息可读取。</p>
          </div>
        </li>
        <li>
          <span class="flow__num mono">03</span>
          <div>
            <strong>上传并升级</strong>
            <p>接口接入后上传升级包，实时回读传输与写入进度。</p>
          </div>
        </li>
        <li>
          <span class="flow__num mono">04</span>
          <div>
            <strong>重启并复核</strong>
            <p>升级完成后刷新版本信息，确认设备重新上线。</p>
          </div>
        </li>
      </ol>
    </article>
  </div>
</template>

<style scoped>
.fw {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.fw-overview {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 22px;
  padding: 20px 22px;
}

.fw-overview__identity {
  display: flex;
  align-items: center;
  gap: 15px;
  min-width: 0;
}

.fw-overview__icon {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  flex: 0 0 52px;
  border-radius: 15px;
  color: var(--primary);
  background: var(--primary-weak);
  border: 1px solid color-mix(in srgb, var(--primary) 16%, transparent);
}

.fw-kicker {
  display: block;
  margin-bottom: 2px;
  color: var(--text-3);
  font-size: var(--fs-xs);
  font-weight: 600;
}

.fw-version {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.fw-version strong {
  font-size: 27px;
  font-weight: 800;
  line-height: 1.15;
  letter-spacing: -0.03em;
}

.fw-device {
  margin-top: 3px;
  color: var(--text-3);
  font-size: 11px;
}

.fw-overview__meta {
  display: flex;
  align-items: center;
  gap: 18px;
  flex-wrap: wrap;
}

.fw-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 88px;
  padding-left: 18px;
  border-left: 1px solid var(--border);
}

.fw-meta span {
  color: var(--text-3);
  font-size: 10.5px;
}

.fw-meta strong {
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 700;
}

.fw-meta strong.is-warning {
  color: var(--warning);
}

.fw-banner {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 10px 13px;
  border: 1px solid color-mix(in srgb, var(--warning) 22%, transparent);
  border-radius: var(--radius-sm);
  background: var(--warning-weak);
  color: var(--warning);
  font-size: var(--fs-xs);
}

.fw-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(320px, 0.8fr);
  align-items: start;
  gap: 14px;
}

.fw-side {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dropzone {
  position: relative;
  display: flex;
  align-items: center;
  flex-direction: column;
  justify-content: center;
  min-height: 206px;
  padding: 26px 20px;
  border: 1.5px dashed var(--border-strong);
  border-radius: 14px;
  background:
    radial-gradient(circle at 50% 0, rgba(31, 107, 255, 0.055), transparent 58%),
    var(--surface-2);
  text-align: center;
  cursor: pointer;
  outline: none;
  transition: border-color 0.16s ease, background 0.16s ease, transform 0.16s ease;
}

.dropzone:hover,
.dropzone:focus-visible {
  border-color: var(--primary);
  background-color: var(--primary-weak);
}

.dropzone.is-drag {
  border-color: var(--primary);
  background: var(--primary-weak);
  transform: translateY(-1px);
}

.dropzone.has-file {
  border-style: solid;
  border-color: color-mix(in srgb, var(--success) 35%, var(--border));
  background: color-mix(in srgb, var(--success-weak) 46%, var(--surface));
}

.dropzone__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.dropzone__icon {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  margin-bottom: 12px;
  border-radius: 14px;
  background: var(--surface);
  color: var(--primary);
  box-shadow: var(--shadow-sm);
}

.dropzone.has-file .dropzone__icon {
  color: var(--success);
}

.dropzone strong {
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 700;
}

.dropzone small {
  margin-top: 4px;
  color: var(--text-3);
  font-size: 10.5px;
}

.file-error {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  color: var(--danger);
  background: var(--danger-weak);
  font-size: 10.5px;
}

.file-card {
  margin-top: 12px;
  padding: 13px 14px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-2);
}

.file-card__main {
  display: flex;
  align-items: center;
  gap: 10px;
}

.file-card__icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  border-radius: 9px;
  background: var(--surface);
  color: var(--primary);
  box-shadow: var(--shadow-sm);
}

.file-card__text {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.file-card__text strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 700;
}

.file-card__text small {
  color: var(--text-3);
  font-size: 10px;
}

.hash {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 9px;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--border);
  font-size: 10px;
}

.hash span {
  color: var(--text-3);
  font-weight: 700;
}

.hash code {
  overflow-wrap: anywhere;
  color: var(--text-2);
  font-family: var(--mono);
}

.package-tips {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 12px;
  color: var(--text-3);
  font-size: 10.5px;
}

.package-tips p {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

.package-tips svg {
  flex: 0 0 auto;
  margin-top: 1px;
  color: var(--primary);
}

.preflight {
  display: flex;
  flex-direction: column;
  padding: 8px 18px 14px;
}

.preflight__item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 9px 0;
  border-bottom: 1px solid var(--border);
}

.preflight__item:last-child {
  border-bottom: none;
}

.preflight__icon {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex: 0 0 22px;
  margin-top: 1px;
  border-radius: 50%;
}

.preflight__icon.is-pass {
  color: var(--success);
  background: var(--success-weak);
}

.preflight__icon.is-warn {
  color: var(--warning);
  background: var(--warning-weak);
}

.preflight__icon.is-fail {
  color: var(--danger);
  background: var(--danger-weak);
}

.preflight__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.preflight__text strong {
  color: var(--text);
  font-size: 11.5px;
  font-weight: 700;
}

.preflight__text small {
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.5;
}

.execute-state {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 13px;
}

.execute-state__icon {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 34px;
  border-radius: 9px;
  color: var(--warning);
  background: var(--warning-weak);
}

.execute-state strong {
  display: block;
  color: var(--text);
  font-size: var(--fs-sm);
  font-weight: 700;
}

.execute-state p {
  margin-top: 3px;
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.65;
}

.execute-note {
  margin-top: 8px;
  color: var(--text-4);
  font-size: 9.5px;
  line-height: 1.55;
}

.flow {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin: 0;
  padding: 18px 22px 20px;
  list-style: none;
}

.flow li {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--surface-2);
}

.flow__num {
  color: var(--primary);
  font-size: 13px;
  font-weight: 800;
}

.flow strong {
  display: block;
  color: var(--text);
  font-size: 11.5px;
  font-weight: 700;
}

.flow p {
  margin-top: 3px;
  color: var(--text-3);
  font-size: 10px;
  line-height: 1.55;
}

@media (max-width: 1180px) {
  .fw-overview {
    align-items: flex-start;
    flex-direction: column;
  }

  .fw-overview__meta {
    width: 100%;
  }

  .fw-meta:first-child {
    padding-left: 0;
    border-left: 0;
  }

  .fw-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .flow {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 680px) {
  .fw-overview__meta {
    gap: 12px;
  }

  .fw-meta {
    min-width: 72px;
    padding-left: 12px;
  }

  .fw-version strong {
    font-size: 23px;
  }

  .flow {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
