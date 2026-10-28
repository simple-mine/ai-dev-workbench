import { http } from './http'

export interface UserRow {
  id: string
  name: string
  orgName: string
  status: 'active' | 'frozen'
}

/** 分页查询用户列表 */
export function listUsers(params: { keyword?: string; page: number; size: number }) {
  return http.get<unknown, { rows: UserRow[]; total: number }>('/v1/users', { params })
}

/** 冻结用户 */
export function freezeUser(id: string) {
  return http.post<unknown, void>(`/v1/users/${id}/freeze`)
}
