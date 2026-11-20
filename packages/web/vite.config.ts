import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      // 默认打 8791；本机已有别的实例占口时，用 AIDP_API_TARGET 指到自己的 AIDP_PORT
      '/api': process.env.AIDP_API_TARGET ?? 'http://127.0.0.1:8791',
    },
  },
})
