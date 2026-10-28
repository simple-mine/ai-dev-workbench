<script setup lang="ts">
/** 关键字搜索条：受控组件，输入即触发 search 事件（防抖 300ms 由父级处理） */
const props = defineProps<{ keyword: string; placeholder?: string }>()
const emit = defineEmits<{
  (e: 'update:keyword', v: string): void
  (e: 'search', v: string): void
}>()

function onInput(e: Event) {
  emit('update:keyword', (e.target as HTMLInputElement).value)
}
</script>

<template>
  <div class="search-bar" data-testid="search-bar">
    <input :value="props.keyword" :placeholder="props.placeholder ?? '搜索'" @input="onInput" />
    <van-button type="primary" size="small" @click="emit('search', props.keyword)">查询</van-button>
  </div>
</template>

<style scoped>
.search-bar { display: flex; gap: 8px; margin-bottom: 12px; }
.search-bar input { flex: 1; padding: 6px 10px; border: 1px solid #dcdee0; border-radius: 4px; }
</style>
