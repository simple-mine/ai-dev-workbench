import { UnitOutputSchema, type UnitOutput } from '../model/facts.js'
import { buildUnitPrompt, type TaskbookContext } from './taskbook.js'
import type { AnalysisUnit } from './units.js'

export interface SdkConfig {
  baseUrl: string
  apiKey: string
  model: string
}

/** 从环境变量读取 OpenAI 兼容端点配置 */
export function loadSdkConfig(env: NodeJS.ProcessEnv = process.env): SdkConfig | null {
  const baseUrl = env.AI_BASE_URL?.trim()
  const apiKey = env.AI_API_KEY?.trim()
  const model = env.AI_MODEL?.trim()
  if (!baseUrl || !apiKey || !model) return null
  return { baseUrl, apiKey, model }
}

export type ModelCaller = (prompt: string) => Promise<string>

/** 默认模型调用：Vercel AI SDK + OpenAI 兼容端点（懒加载，避免未配置时引依赖开销） */
export function createDefaultCaller(cfg: SdkConfig): ModelCaller {
  return async (prompt: string): Promise<string> => {
    const { createOpenAI } = await import('@ai-sdk/openai')
    const { generateText } = await import('ai')
    const provider = createOpenAI({ baseURL: cfg.baseUrl, apiKey: cfg.apiKey })
    const { text } = await generateText({ model: provider(cfg.model), prompt })
    return text
  }
}

/** 从模型回复中提取 JSON 对象（容忍代码围栏与前后解释文字） */
export function extractJson(text: string): unknown {
  let t = text.trim()
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/)
  if (fence && fence[1]) t = fence[1].trim()
  const start = t.indexOf('{')
  const end = t.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('回复中找不到 JSON 对象')
  return JSON.parse(t.slice(start, end + 1))
}

export interface SdkUnitResult {
  unitId: string
  ok: boolean
  output: UnitOutput | null
  error?: string
}

/** sdk 引擎执行单个分析单元：prompt → 模型 → JSON 提取 → zod 校验（失败带错误重试一次） */
export async function runSdkUnit(
  unit: AnalysisUnit,
  ctx: TaskbookContext,
  rootPath: string,
  call: ModelCaller,
): Promise<SdkUnitResult> {
  const prompt = buildUnitPrompt(unit, ctx, rootPath)
  let lastError = ''
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let text: string
    try {
      text = await call(prompt)
    } catch (err) {
      lastError = `模型调用失败：${err instanceof Error ? err.message : String(err)}`
      continue
    }
    try {
      const json = extractJson(text)
      const parsed = UnitOutputSchema.safeParse(json)
      if (parsed.success) return { unitId: unit.id, ok: true, output: parsed.data }
      lastError = `schema 校验失败：${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).slice(0, 5).join('; ')}`
    } catch (err) {
      lastError = `JSON 解析失败：${err instanceof Error ? err.message : String(err)}`
    }
  }
  return { unitId: unit.id, ok: false, output: null, error: lastError }
}
