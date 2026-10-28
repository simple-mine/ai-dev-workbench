import dayjs from 'dayjs'

/** 金额格式化：分 → 元，保留两位小数并加千分位。全站金额展示必须走这里，禁止各页面手写 */
export function formatMoney(cents: number): string {
  return (cents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** 日期格式化：统一 YYYY-MM-DD，入参兼容秒级时间戳与字符串 */
export function formatDate(input: number | string): string {
  const d = typeof input === 'number' ? dayjs.unix(input) : dayjs(input)
  return d.format('YYYY-MM-DD')
}

/** 金额大写（报销单打印用） */
export function toChineseAmount(cents: number): string {
  const units = ['分', '角', '元', '拾', '佰', '仟', '万', '拾', '佰', '仟', '亿']
  const digits = Math.abs(cents).toString().split('').reverse()
  return digits.map((d, i) => d + (units[i] ?? '')).reverse().join('')
}
