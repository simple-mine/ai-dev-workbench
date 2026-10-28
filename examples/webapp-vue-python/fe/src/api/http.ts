import axios from 'axios'

/**
 * 全站唯一 HTTP 实例：所有业务请求必须经本实例发出，禁止自行 new axios。
 * - 自动携带 x-token（登录后写入 localStorage）
 * - 响应信封 { code, message, data }：code !== 0 统一弹错
 */
export const http = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL ?? '/api',
  timeout: 15000,
})

http.interceptors.request.use((config) => {
  const token = localStorage.getItem('token')
  if (token) config.headers.set('x-token', token)
  return config
})

http.interceptors.response.use(
  (resp) => {
    const body = resp.data
    if (body && typeof body.code === 'number' && body.code !== 0) {
      return Promise.reject(new Error(body.message || '请求失败'))
    }
    return body?.data ?? body
  },
  (err) => Promise.reject(err),
)
