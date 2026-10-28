<script setup lang="ts">
import { onMounted, ref } from 'vue'
import SearchBar from '../components/SearchBar.vue'
import UserTable from '../components/UserTable.vue'
import { freezeUser, listUsers, type UserRow } from '../api/user'

/** 用户列表页：标准「搜索 + 表格 + 分页」装配 */
const keyword = ref('')
const rows = ref<UserRow[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)

async function load() {
  loading.value = true
  try {
    const data = await listUsers({ keyword: keyword.value, page: page.value, size: 20 })
    rows.value = data.rows
    total.value = data.total
  } finally {
    loading.value = false
  }
}

async function onFreeze(id: string) {
  await freezeUser(id)
  await load()
}

onMounted(load)
</script>

<template>
  <section data-testid="user-list-page">
    <SearchBar v-model:keyword="keyword" @search="load" />
    <UserTable :rows="rows" :loading="loading" @freeze="onFreeze" />
    <van-pagination v-model="page" :total-items="total" :items-per-page="20" @change="load" />
  </section>
</template>
