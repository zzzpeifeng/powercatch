<template>
  <div class="domainbar">
    <span style="font-size:12px;color:var(--text-3);flex-shrink:0">域名</span>
    <span
      v-for="(filter, index) in filters"
      :key="index"
      class="tag-item"
    >
      <span>{{ filter }}</span>
      <span class="tag-remove" @click="removeFilter(index)">×</span>
    </span>
    <input
      ref="inputRef"
      v-model="inputValue"
      class="flex-1 min-w-[160px] outline-none border-none bg-transparent"
      style="height:24px;font-size:12px;color:var(--text)"
      placeholder="输入域名后回车，支持 * 通配符"
      @keydown.enter.prevent="addFilter"
      @keydown.backspace="handleBackspace"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'

const props = defineProps<{
  modelValue: string[]
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: string[]): void
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const inputValue = ref<string>('')
const filters = ref<string[]>([...props.modelValue])

watch(
  () => props.modelValue,
  (newVal) => {
    filters.value = [...newVal]
  },
  { deep: true }
)

function addFilter(): void {
  const value = inputValue.value.trim()
  if (!value) return
  if (filters.value.includes(value)) {
    inputValue.value = ''
    return
  }
  filters.value.push(value)
  inputValue.value = ''
  emit('update:modelValue', [...filters.value])
}

function removeFilter(index: number): void {
  filters.value.splice(index, 1)
  emit('update:modelValue', [...filters.value])
}

function handleBackspace(): void {
  if (inputValue.value === '' && filters.value.length > 0) {
    removeFilter(filters.value.length - 1)
  }
}

function focusInput(): void {
  inputRef.value?.focus()
}

defineExpose({ focusInput })
</script>
