<template>
  <nav class="rail" aria-label="工具轨" ref="railRef">
    <button
      type="button"
      title="抓包"
      class="rail-btn"
      :class="{ 'is-on': activeGroup === 'capture' }"
      @click="selectCapture"
    >
      <svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 4v2M12 18v2M4 12h2M18 12h2"/></svg>
    </button>
    <button
      type="button"
      title="过滤"
      class="rail-btn"
      :class="{ 'is-on': filterPanelOpen }"
      @click="emit('focus-filter')"
    >
      <svg class="ico" viewBox="0 0 24 24"><path d="M4 6h16l-6 7v5l-4 2v-7L4 6z"/></svg>
    </button>
    <div class="rail-sep"></div>
    <button
      type="button"
      title="拦截"
      class="rail-btn"
      :class="{ 'is-on': openMenu === 'intercept' || interceptActive }"
      @click="toggleMenu('intercept', $event)"
    >
      <svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M12 9v6M9 12h6"/></svg>
    </button>
    <button
      type="button"
      title="映射"
      class="rail-btn"
      :class="{ 'is-on': openMenu === 'map' || mapActive }"
      @click="toggleMenu('map', $event)"
    >
      <svg class="ico" viewBox="0 0 24 24"><path d="M4 7h10M4 12h16M4 17h10"/><path d="M16 7h4M16 17h4"/></svg>
    </button>
    <div class="rail-sep"></div>
    <button
      type="button"
      title="会话"
      class="rail-btn"
      :class="{ 'is-on': openMenu === 'session' }"
      @click="toggleMenu('session', $event)"
    >
      <svg class="ico" viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8 9h8M8 13h5"/></svg>
    </button>
    <button
      type="button"
      title="AI"
      class="rail-btn"
      :class="{ 'is-on': openMenu === 'ai' }"
      @click="toggleMenu('ai', $event)"
    >
      <svg class="ico" viewBox="0 0 24 24"><path d="M12 3v3M12 18v3M4.9 6.5l2.1 2.1M17 15.4l2.1 2.1M3 12h3M18 12h3M4.9 17.5l2.1-2.1M17 8.6l2.1-2.1"/><circle cx="12" cy="12" r="3"/></svg>
    </button>
    <div class="grow"></div>
    <button
      type="button"
      title="SSL 错误"
      class="rail-btn"
      @click="router.push('/ssl-errors')"
    >
      <svg class="ico" viewBox="0 0 24 24"><rect x="6" y="11" width="12" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 018 0v3"/></svg>
    </button>
    <button
      type="button"
      title="设置"
      class="rail-btn"
      @click="router.push('/settings')"
    >
      <svg class="ico" viewBox="0 0 24 24">
        <path d="M12 15.2A3.2 3.2 0 1 0 12 8.8a3.2 3.2 0 0 0 0 6.4z" />
        <path d="M19.4 13.1a7.6 7.6 0 0 0 .05-2.2l2.05-1.45-1.95-3.38-2.42.78a7.4 7.4 0 0 0-1.9-1.1L14.8 3h-5.6l-.43 2.75a7.4 7.4 0 0 0-1.9 1.1l-2.42-.78-1.95 3.38 2.05 1.45a7.6 7.6 0 0 0 .05 2.2L2.55 14.55l1.95 3.38 2.42-.78a7.4 7.4 0 0 0 1.9 1.1L9.2 21h5.6l.43-2.75a7.4 7.4 0 0 0 1.9-1.1l2.42.78 1.95-3.38-2.05-1.45z" />
      </svg>
    </button>

    <div
      v-if="openMenu"
      class="rail-menu"
      :style="{ top: menuTop + 'px' }"
    >
      <template v-if="openMenu === 'intercept'">
        <button type="button" :class="{ 'is-on': showBreakpointRules }" @click="pick('toggle-breakpoint')">
          断点 <span v-if="breakpointCount" class="count">{{ breakpointCount }}</span>
        </button>
        <button type="button" :class="{ 'is-on': showRewriteRules }" @click="pick('toggle-rewrite-rules')">
          Rewrite Rules <span v-if="rewriteRulesCount" class="count">{{ rewriteRulesCount }}</span>
        </button>
        <button type="button" :class="{ 'is-on': showAutoResponderRules }" @click="pick('toggle-auto-responder')">
          Auto Responder <span v-if="autoResponderCount" class="count">{{ autoResponderCount }}</span>
        </button>
      </template>
      <template v-else-if="openMenu === 'map'">
        <button type="button" :class="{ 'is-on': showMapLocalRules }" @click="pick('toggle-map-local')">
          Map Local <span v-if="mapLocalCount" class="count">{{ mapLocalCount }}</span>
        </button>
        <button type="button" :class="{ 'is-on': showMapRemoteRules }" @click="pick('toggle-map-remote')">
          Map Remote <span v-if="mapRemoteCount" class="count">{{ mapRemoteCount }}</span>
        </button>
        <button type="button" :class="{ 'is-on': showDnsOverrideRules }" @click="pick('toggle-dns-override')">
          DNS 覆盖 <span v-if="dnsOverrideCount" class="count">{{ dnsOverrideCount }}</span>
        </button>
      </template>
      <template v-else-if="openMenu === 'session'">
        <button type="button" :disabled="checkedCount !== 2" @click="pick('open-diff')">
          Diff 视图 <span class="count">{{ checkedCount }}/2</span>
        </button>
        <button type="button" @click="pick('toggle-cookie-manager')">
          Cookie 管理器 <span v-if="cookieCount" class="count">{{ cookieCount }}</span>
        </button>
        <button type="button" @click="pick('import-har')">导入 HAR</button>
        <button type="button" :disabled="totalCount === 0" @click="pick('export-har')">导出 HAR</button>
        <button type="button" @click="pick('toggle-session-manager')">会话管理</button>
      </template>
      <template v-else-if="openMenu === 'ai'">
        <button type="button" @click="pick('toggle-agent')">打开 / 收起 Agent 对话</button>
      </template>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'

const props = defineProps<{
  checkedCount: number
  totalCount: number
  breakpointCount: number
  showBreakpointRules: boolean
  mapLocalCount: number
  showMapLocalRules: boolean
  mapRemoteCount: number
  showMapRemoteRules: boolean
  autoResponderCount: number
  showAutoResponderRules: boolean
  rewriteRulesCount: number
  showRewriteRules: boolean
  dnsOverrideCount: number
  showDnsOverrideRules: boolean
  cookieCount: number
  filterPanelOpen: boolean
}>()

const emit = defineEmits<{
  (e: 'focus-filter'): void
  (e: 'toggle-breakpoint'): void
  (e: 'toggle-map-local'): void
  (e: 'toggle-map-remote'): void
  (e: 'toggle-auto-responder'): void
  (e: 'toggle-rewrite-rules'): void
  (e: 'toggle-dns-override'): void
  (e: 'open-diff'): void
  (e: 'toggle-session-manager'): void
  (e: 'toggle-cookie-manager'): void
  (e: 'import-har'): void
  (e: 'export-har'): void
  (e: 'toggle-agent'): void
}>()

const router = useRouter()
const railRef = ref<HTMLElement | null>(null)
const openMenu = ref<'intercept' | 'map' | 'session' | 'ai' | null>(null)
const menuTop = ref(8)
const activeGroup = ref<'capture' | 'filter'>('capture')

const interceptActive = computed(() =>
  props.showBreakpointRules || props.showRewriteRules || props.showAutoResponderRules,
)
const mapActive = computed(() =>
  props.showMapLocalRules || props.showMapRemoteRules || props.showDnsOverrideRules,
)

function selectCapture(): void {
  activeGroup.value = 'capture'
  openMenu.value = null
}

function toggleMenu(menu: 'intercept' | 'map' | 'session' | 'ai', event: MouseEvent): void {
  if (openMenu.value === menu) {
    openMenu.value = null
    return
  }
  const btn = event.currentTarget as HTMLElement
  const rail = railRef.value
  if (rail) {
    menuTop.value = btn.offsetTop
  }
  openMenu.value = menu
}

type RailEvent =
  | 'toggle-breakpoint'
  | 'toggle-map-local'
  | 'toggle-map-remote'
  | 'toggle-auto-responder'
  | 'toggle-rewrite-rules'
  | 'toggle-dns-override'
  | 'open-diff'
  | 'toggle-session-manager'
  | 'toggle-cookie-manager'
  | 'import-har'
  | 'export-har'
  | 'toggle-agent'

function pick(eventName: RailEvent): void {
  switch (eventName) {
    case 'toggle-breakpoint': emit('toggle-breakpoint'); break
    case 'toggle-map-local': emit('toggle-map-local'); break
    case 'toggle-map-remote': emit('toggle-map-remote'); break
    case 'toggle-auto-responder': emit('toggle-auto-responder'); break
    case 'toggle-rewrite-rules': emit('toggle-rewrite-rules'); break
    case 'toggle-dns-override': emit('toggle-dns-override'); break
    case 'open-diff': emit('open-diff'); break
    case 'toggle-session-manager': emit('toggle-session-manager'); break
    case 'toggle-cookie-manager': emit('toggle-cookie-manager'); break
    case 'import-har': emit('import-har'); break
    case 'export-har': emit('export-har'); break
    case 'toggle-agent': emit('toggle-agent'); break
  }
  openMenu.value = null
}

function handleClickOutside(event: MouseEvent): void {
  if (railRef.value && !railRef.value.contains(event.target as Node)) {
    openMenu.value = null
  }
}

onMounted(() => document.addEventListener('mousedown', handleClickOutside))
onUnmounted(() => document.removeEventListener('mousedown', handleClickOutside))
</script>
