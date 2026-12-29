<template>
  <div id="app-root" class="h-screen flex flex-col overflow-hidden" style="background: var(--bg); color: var(--text);">
    <TitleBar />
    <router-view v-slot="{ Component }">
      <keep-alive :include="['DiffView']">
        <component :is="Component" class="flex-1 min-h-0 overflow-hidden" />
      </keep-alive>
    </router-view>
    <ToastContainer />
    <BreakpointDialog />
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import TitleBar from './components/TitleBar.vue'
import ToastContainer from './components/ToastContainer.vue'
import BreakpointDialog from './components/BreakpointDialog.vue'
import { useSettingsStore } from './stores/settings-store'
import { useRequestStore } from './stores/request-store'
import { useBreakpointStore } from './stores/breakpoint-store'
import { ipc } from './services/ipc'

const settingsStore = useSettingsStore()
const requestStore = useRequestStore()
const breakpointStore = useBreakpointStore()

let unsubStream: (() => void) | null = null
let unsubBreakpoint: (() => void) | null = null

onMounted(async () => {
  await settingsStore.loadSettings()
  settingsStore.applyTheme()

  requestStore.domainFilters = [...settingsStore.domainFilters]
  await ipc.proxy.setDomainFilters(settingsStore.domainFilters)

  await requestStore.loadProxyStatus()
  await requestStore.loadDeviceAliases()
  await breakpointStore.loadRules()

  unsubBreakpoint = ipc.breakpoint.onIntercepted((session) => {
    breakpointStore.addSession(session)
  })

  unsubStream = requestStore.subscribeToStreamEvents()
})

onUnmounted(() => {
  unsubStream?.()
  unsubBreakpoint?.()
})
</script>
