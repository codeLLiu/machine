<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppIcon from '@/components/AppIcon.vue'
import { useToast } from '@/composables/toast'
import { useAppStore } from '@/stores/app'
import { useNestStore } from '@/stores/nest'
import { useUserStore } from '@/stores/user'

const appStore = useAppStore()
const nestStore = useNestStore()
const userStore = useUserStore()
const router = useRouter()
const toast = useToast()
const menuOpen = ref(false)
const menuRef = ref<HTMLElement | null>(null)

// 设备服务地址：取自 vite.config.ts 的 target，去掉协议头，仅保留 ip:port
const deviceAddress = __API_TARGET__.replace(/^https?:\/\//i, '').replace(/\/+$/, '')

const device = computed(() => ({
  onlineText: nestStore.mode === 'live' ? '设备在线' : '设备离线',
  address: deviceAddress,
  channel: '设备 API',
  notifications: (Array.isArray(nestStore.plcErrors) ? nestStore.plcErrors : []).filter((axis) =>
    [axis.axisPowerErr, axis.axisStatusErr, axis.servoErrorErr, axis.servoAxisErr].some((code) => code && code !== '0'),
  ).length,
  avatar: '机',
}))

const avatarText = computed(() => userStore.displayName.slice(0, 1))

function toggleFullscreen(): void {
  if (document.fullscreenElement) {
    void document.exitFullscreen()
  } else if (document.documentElement.requestFullscreen) {
    void document.documentElement.requestFullscreen().catch(() => {})
  }
}

function showNotifications(): void {
  toast.info('设备告警', device.value.notifications ? `当前有 ${device.value.notifications} 个轴存在错误码` : '暂无轴错误告警')
}

function handleLogout(): void {
  menuOpen.value = false
  nestStore.stopPolling()
  userStore.logout()
  void router.push({ name: 'login' })
}

function onDocumentClick(event: MouseEvent): void {
  if (menuOpen.value && menuRef.value && !menuRef.value.contains(event.target as Node)) {
    menuOpen.value = false
  }
}

function onGlobalKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') menuOpen.value = false
}

onMounted(() => {
  document.addEventListener('click', onDocumentClick)
  document.addEventListener('keydown', onGlobalKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', onDocumentClick)
  document.removeEventListener('keydown', onGlobalKeydown)
})

</script>

<template>
  <header class="topbar">
    <div class="topbar__left">
      <button class="mobile-menu" type="button" aria-label="打开导航" @click="appStore.toggleMobileNav()">
        <AppIcon name="menu" :size="18" />
      </button>
      <span class="online-dot" :class="{ 'online-dot--offline': nestStore.mode !== 'live' }" />
      <strong class="online-text">{{ device.onlineText }}</strong>
      <span class="addr">{{ device.address }}</span>
      <span class="channel">{{ device.channel }}</span>
    </div>

    <div class="topbar__right">
      <button class="icon-btn" type="button" aria-label="设备告警" @click="showNotifications">
        <AppIcon name="bell" :size="19" />
        <span class="badge">{{ device.notifications }}</span>
      </button>
      <button class="icon-btn" type="button" aria-label="全屏" @click="toggleFullscreen">
        <AppIcon name="expand" :size="17" />
      </button>
      <div ref="menuRef" class="user">
        <button class="user__trigger" type="button" aria-label="用户菜单" @click.stop="menuOpen = !menuOpen">
          <span class="user__avatar">{{ avatarText }}</span>
          <AppIcon name="chevronDown" :size="13" />
        </button>

        <Transition name="fade">
          <div v-if="menuOpen" class="user__menu">
            <div class="user__menu-head">
              <strong>{{ userStore.displayName }}</strong>
              <small class="mono">{{ userStore.profile?.account }}</small>
            </div>
            <button class="user__menu-item user__menu-item--danger" type="button" @click="handleLogout">
              <AppIcon name="logout" :size="15" />
              退出登录
            </button>
          </div>
        </Transition>
      </div>
    </div>
  </header>
</template>

<style scoped>
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(var(--s, 1px) * 16);
  height: 64px;
  padding: 0 calc(var(--s, 1px) * 10);
}

.topbar__left,
.topbar__right {
  display: flex;
  align-items: center;
}

.topbar__left {
  gap: calc(var(--s, 1px) * 10);
  font-size: calc(var(--fs, 1px) * 12.5);
}

.online-dot {
  width: calc(var(--s, 1px) * 8);
  height: calc(var(--s, 1px) * 8);
  border-radius: 50%;
  background: var(--success);
  box-shadow: 0 0 0 calc(var(--s, 1px) * 4) color-mix(in srgb, var(--success) 22%, transparent);
}

.online-dot--offline {
  background: var(--warning);
  box-shadow: 0 0 0 calc(var(--s, 1px) * 4) color-mix(in srgb, var(--warning) 22%, transparent);
}

.online-text {
  color: var(--success);
  font-weight: 700;
}

.online-dot--offline + .online-text {
  color: var(--warning);
}

.addr {
  color: var(--text-2);
  font-weight: 600;
}

.channel {
  color: var(--text-3);
}

.topbar__right {
  gap: calc(var(--s, 1px) * 20);
}

.icon-btn {
  position: relative;
  display: grid;
  place-items: center;
  width: calc(var(--s, 1px) * 26);
  height: calc(var(--s, 1px) * 26);
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-2);
  cursor: pointer;
}

.icon-btn svg {
  width: calc(var(--s, 1px) * 19);
  height: calc(var(--s, 1px) * 19);
}

.badge {
  position: absolute;
  top: calc(var(--s, 1px) * -5);
  right: calc(var(--s, 1px) * -7);
  display: grid;
  place-items: center;
  width: calc(var(--s, 1px) * 15);
  height: calc(var(--s, 1px) * 15);
  border: 2px solid var(--bg);
  border-radius: 50%;
  background: var(--danger);
  color: #fff;
  font-size: calc(var(--fs, 1px) * 9);
  line-height: 1;
}

.user {
  display: flex;
  align-items: center;
  position: relative;
}

.user__trigger {
  display: flex;
  align-items: center;
  gap: calc(var(--s, 1px) * 8);
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-2);
  cursor: pointer;
}

.user__avatar {
  display: grid;
  place-items: center;
  width: calc(var(--s, 1px) * 34);
  height: calc(var(--s, 1px) * 34);
  border-radius: 50%;
  background: linear-gradient(135deg, #6e9dff, #3f6fd8);
  color: #fff;
  font-size: calc(var(--fs, 1px) * 14);
  font-weight: 700;
  box-shadow: 0 4px 10px rgba(63, 111, 216, 0.28);
}

.user__menu {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  z-index: 30;
  min-width: 180px;
  overflow: hidden;
  border: 1px solid var(--edge);
  border-radius: 12px;
  background: var(--surface);
  box-shadow: 0 12px 32px var(--shadow);
}

.user__menu-head {
  padding: 12px 14px;
  border-bottom: 1px solid var(--edge);
}

.user__menu-head strong,
.user__menu-head small {
  display: block;
}

.user__menu-head strong {
  color: var(--text);
  font-size: calc(var(--fs, 1px) * 13);
}

.user__menu-head small {
  margin-top: 2px;
  color: var(--text-3);
  font-size: calc(var(--fs, 1px) * 11);
}

.user__menu-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 10px 14px;
  border: 0;
  background: none;
  color: var(--text-2);
  font-size: calc(var(--fs, 1px) * 12.5);
  text-align: left;
  cursor: pointer;
}

.user__menu-item:hover {
  background: var(--surface-2);
  color: var(--text);
}

.user__menu-item--danger:hover {
  color: var(--danger);
}

.mobile-menu {
  display: none;
}

@media (max-width: 900px) {
  .topbar {
    height: 58px;
    padding: 0;
  }

  .mobile-menu {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    margin-right: 2px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text-2);
    cursor: pointer;
  }

  .channel {
    display: none;
  }
}
</style>
