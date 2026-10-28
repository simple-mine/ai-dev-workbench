<script setup lang="ts">
import type { UserRow } from '../api/user'

/**
 * 用户列表表格：全站通用的用户清单展示组件。
 * 装配公式：SearchBar + UserTable + van-pagination。
 */
const props = defineProps<{
  rows: UserRow[]
  loading?: boolean
}>()

const emit = defineEmits<{
  (e: 'freeze', id: string): void
}>()
</script>

<template>
  <van-loading v-if="props.loading" />
  <table v-else class="user-table" data-testid="user-table">
    <thead>
      <tr><th>姓名</th><th>单位</th><th>状态</th><th>操作</th></tr>
    </thead>
    <tbody>
      <tr v-for="row in props.rows" :key="row.id" :data-testid="`user-row-${row.id}`">
        <td>{{ row.name }}</td>
        <td>{{ row.orgName }}</td>
        <td>{{ row.status === 'active' ? '正常' : '冻结' }}</td>
        <td><van-button size="small" @click="emit('freeze', row.id)">冻结</van-button></td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.user-table { width: 100%; border-collapse: collapse; }
.user-table th, .user-table td { padding: 8px 12px; border-bottom: 1px solid #eee; text-align: left; }
</style>
