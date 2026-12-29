<template>
  <div
    v-if="store.hasActiveFilters"
    class="flex items-center gap-1.5 px-2 py-1.5 overflow-x-auto"
    style="border-bottom:1px solid var(--line);background:var(--surface-2)"
  >
    <span class="shrink-0" style="font-size:12px;color:var(--text-3)">过滤：</span>

    <button
      v-if="store.filterState.methods.length > 0"
      class="badge badge-accent shrink-0"
      @click="store.removeFilterGroup('methods')"
    >
      <span>{{ store.filterState.methods.join(', ') }}</span>
      <span style="margin-left:4px;opacity:.7">&times;</span>
    </button>

    <button
      v-if="store.filterState.statusGroups.length > 0"
      class="badge badge-err shrink-0"
      @click="store.removeFilterGroup('statusGroups')"
    >
      <span>{{ store.filterState.statusGroups.join(', ') }}</span>
      <span style="margin-left:4px;opacity:.7">&times;</span>
    </button>

    <button
      v-if="store.filterState.contentTypes.length > 0"
      class="badge badge-warn shrink-0"
      @click="store.removeFilterGroup('contentTypes')"
    >
      <span>{{ store.filterState.contentTypes.join(', ') }}</span>
      <span style="margin-left:4px;opacity:.7">&times;</span>
    </button>

    <button
      v-if="store.filterState.durationRanges.length > 0"
      class="badge badge-warn shrink-0"
      @click="store.removeFilterGroup('durationRanges')"
    >
      <span>{{ formatDurationLabels() }}</span>
      <span style="margin-left:4px;opacity:.7">&times;</span>
    </button>

    <button
      v-if="store.filterState.sizeRanges.length > 0"
      class="badge shrink-0"
      @click="store.removeFilterGroup('sizeRanges')"
    >
      <span>{{ formatSizeLabels() }}</span>
      <span style="margin-left:4px;opacity:.7">&times;</span>
    </button>

    <button
      v-if="store.filterState.clientIps.length > 0"
      class="badge badge-ok shrink-0"
      @click="store.removeFilterGroup('clientIps')"
    >
      <span>IP: {{ store.filterState.clientIps.join(', ') }}</span>
      <span style="margin-left:4px;opacity:.7">&times;</span>
    </button>

    <button
      v-if="store.filterState.graphQLOperations.length > 0"
      class="badge badge-accent shrink-0"
      @click="store.removeFilterGroup('graphQLOperations')"
    >
      <span>GraphQL: {{ formatGraphQLLabels() }}</span>
      <span style="margin-left:4px;opacity:.7">&times;</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { useRequestStore } from '../stores/request-store'
import type { DurationRange, SizeRange, GraphQLFilterOperation } from '../services/types'

const store = useRequestStore()

const durationLabels: Record<DurationRange, string> = {
  fast: '<100ms',
  normal: '100-500ms',
  slow: '500ms-1s',
  very_slow: '>1s',
  pending: '待响应',
}

const sizeLabels: Record<SizeRange, string> = {
  empty: '空',
  tiny: '<1KB',
  small: '1-10KB',
  medium: '10-100KB',
  large: '>100KB',
}

const graphQLLabels: Record<GraphQLFilterOperation, string> = {
  query: 'Query',
  mutation: 'Mutation',
  subscription: 'Subscription',
  graphql: 'GraphQL (通用)',
  'non-graphql': '非 GraphQL',
}

function formatDurationLabels(): string {
  return store.filterState.durationRanges.map(d => durationLabels[d] || d).join(', ')
}

function formatSizeLabels(): string {
  return store.filterState.sizeRanges.map(s => sizeLabels[s] || s).join(', ')
}

function formatGraphQLLabels(): string {
  return store.filterState.graphQLOperations.map(op => graphQLLabels[op] || op).join(', ')
}
</script>
