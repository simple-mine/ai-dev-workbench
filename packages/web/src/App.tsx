import { useCallback, useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { Alert, App as AntApp, AutoComplete, Button, Card, Descriptions, Empty, Layout, List, Menu, Space, Spin, Tabs, Tag, Typography } from 'antd'
import type { MenuProps } from 'antd'
import {
  DeploymentUnitOutlined,
  DeleteOutlined,
  FileTextOutlined,
  FolderAddOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  MedicineBoxOutlined,
  MergeCellsOutlined,
  ProjectOutlined,
  RocketOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons'
import ArchivePanel from './ArchivePanel.js'
import {
  CandidateProject,
  FleetProject,
  ProjectDetail,
  WorkspaceGroup,
  getFleet,
  getFile,
  getProject,
  getRoots,
  postAnalyze,
  postInit,
  postMerge,
  postWorkspace,
} from './api.js'

const { Sider, Content, Header } = Layout

const STATUS_TAG: Record<string, { color: string; text: string }> = {
  fresh: { color: 'green', text: '健康' },
  stale: { color: 'red', text: '待回写' },
  'no-kb': { color: 'default', text: '无 kb' },
  'no-anchor': { color: 'orange', text: '未提交 kb' },
  'not-a-repo': { color: 'default', text: '非 git' },
  error: { color: 'red', text: '异常' },
}

/** 保鲜面板文案：提交归因分组 + 多仓逐仓明细（与 aidp check 输出同款展示） */
function freshnessAlertText(check: ProjectDetail['check']): { message: string; description: string } {
  if (check.status !== 'stale') return { message: 'kb 与源码同步', description: '' }
  const commits = check.commits ?? []
  const commitCount = commits.filter((g) => g.hash !== '').length
  const groups = commits
    .slice(0, 5)
    .map((g) => `${g.hash === '' ? '（未提交）' : g.hash.slice(0, 8)} ${g.date.slice(0, 10)} ${g.subject}（${g.files.length} 文件）`)
  const files =
    check.repos && check.repos.length > 0
      ? check.repos
          .filter((r) => r.stale)
          .flatMap((r) => [`[${r.dir}] 基线 ${r.head.slice(0, 8)} 以来：`, ...r.relevant.slice(0, 10).map((c) => `  ${c.status} ${c.path}`)])
      : check.relevant.slice(0, 10).map((c) => `${c.status} ${c.path}`)
  return {
    message: `kb 待回写（漂移来自 ${commitCount} 个提交，${check.relevant.length} 个知识相关变更未同步）`,
    description: [...groups, ...(groups.length > 0 ? [''] : []), ...files].join('\n').trim(),
  }
}

export default function App() {
  const { message, modal } = AntApp.useApp()
  const [roots, setRoots] = useState<string[]>([])
  const [root, setRoot] = useState('')
  const [rootInput, setRootInput] = useState('')
  const [fleet, setFleet] = useState<FleetProject[]>([])
  const [candidates, setCandidates] = useState<CandidateProject[]>([])
  const [workspaces, setWorkspaces] = useState<WorkspaceGroup[]>([])
  const [fleetLoading, setFleetLoading] = useState(false)
  const [selected, setSelected] = useState<string>('')
  const [detail, setDetail] = useState<ProjectDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [viewer, setViewer] = useState<{ title: string; content: string } | null>(null)

  useEffect(() => {
    getRoots()
      .then((r) => {
        setRoots(r.roots)
        if (r.roots[0]) {
          setRoot(r.roots[0])
          setRootInput(r.roots[0])
        }
      })
      .catch((e: Error) => message.error(`加载扫描根失败：${e.message}`))
  }, [message])

  const loadFleet = useCallback(
    (r: string) => {
      if (!r) return
      setFleetLoading(true)
      getFleet(r)
        .then((d) => {
          setFleet(d.fleet)
          setCandidates(d.candidates ?? [])
          setWorkspaces(d.workspaces ?? [])
        })
        .catch((e: Error) => message.error(e.message))
        .finally(() => setFleetLoading(false))
    },
    [message],
  )

  useEffect(() => {
    loadFleet(root)
  }, [root, loadFleet])

  const loadDetail = useCallback(
    (p: string) => {
      setDetailLoading(true)
      setSelected(p)
      getProject(p)
        .then(setDetail)
        .catch((e: Error) => message.error(e.message))
        .finally(() => setDetailLoading(false))
    },
    [message],
  )

  const openFile = useCallback(
    (absDir: string, rel: string) => {
      getFile(`${absDir}/${rel}`)
        .then((f) => setViewer({ title: rel, content: f.content }))
        .catch((e: Error) => message.error(e.message))
    },
    [message],
  )

  const runAction = useCallback(
    async (kind: 'init' | 'analyze' | 'merge') => {
      if (!selected) return
      setBusy(true)
      try {
        if (kind === 'init') {
          const r = await postInit(selected)
          message.success(
            r.workspace
              ? `工作区初始化完成：${r.workspace.name}（${r.workspace.projects} 仓库）路由 AGENTS.md、门禁与共享 docs 已落位`
              : `初始化完成：门禁 ${r.scaffold['checkScript']}，脚本手架已落位`,
          )
        } else if (kind === 'analyze') {
          const r = await postAnalyze(selected)
          modal.info({
            title: `分析工作单已生成（${r.units.length} 个单元）`,
            width: 680,
            content: (
              <div>
                <p>
                  下一步：在 <b>ZCode（或其他 AI 会话）中打开该项目</b>
                  <Typography.Text code>{selected}</Typography.Text>，粘贴这段提示词让它执行：
                </p>
                <Typography.Paragraph
                  copyable={{ text: r.prompt, tooltips: ['复制提示词', '已复制'] }}
                  style={{ background: '#f6f8fa', padding: 12, borderRadius: 6, whiteSpace: 'pre-wrap', fontSize: 12 }}
                >
                  {r.prompt}
                </Typography.Paragraph>
                <p>
                  AI 执行完单元产出后，回到这里点「③ 合并」完成接入。
                  {(detail?.manifest.entries ?? 0) > 0 || (detail?.manifest.curated ?? 0) > 0
                    ? ''
                    : '（门禁与 docs 种子已随本步自动落位，无需再点 ①）'}
                </p>
                <p>
                  <Typography.Text type="secondary">单元：{r.units.map((u) => u.id).join('、')}</Typography.Text>
                </p>
              </div>
            ),
          })
        } else {
          const r = await postMerge(selected)
          message.success(
            `合并完成：有效单元 ${r.valid}/${r.total}，写入 ${r.written} 篇，保护 ${r.protected} 篇${r.removed ? `，回收 ${r.removed} 篇` : ''}`,
          )
        }
        loadDetail(selected)
        loadFleet(root)
      } catch (e) {
        message.error((e as Error).message)
      } finally {
        setBusy(false)
      }
    },
    [selected, root, detail, loadDetail, loadFleet, message, modal],
  )

  const fileList = (files: { path: string }[], absDir: string, emptyText: string) => (
    <List
      size="small"
      locale={{ emptyText: emptyText }}
      dataSource={files}
      renderItem={(f) => (
        <List.Item
          style={{ cursor: 'pointer', padding: '6px 12px' }}
          onClick={() => openFile(absDir, f.path)}
          actions={[<FileTextOutlined key="open" />]}
        >
          <Typography.Text style={{ fontFamily: 'monospace' }}>{f.path}</Typography.Text>
        </List.Item>
      )}
    />
  )

  const genWorkspace = useCallback(
    async (wsRoot: string) => {
      setBusy(true)
      try {
        const r = await postWorkspace(wsRoot)
        message.success(`${r.message} → ${r.file}`)
      } catch (e) {
        message.error((e as Error).message)
      } finally {
        setBusy(false)
      }
    },
    [message],
  )

  const projectItem = (p: { root: string; name: string; marker?: string }) => ({
    key: p.root,
    icon: <FolderAddOutlined />,
    onClick: () => loadDetail(p.root),
    style: selected === p.root ? { background: '#e6f4ff' } : undefined,
    label: (
      <Space>
        <span>{p.name}</span>
        {p.marker ? <Tag>{p.marker}</Tag> : null}
      </Space>
    ),
  })

  // 待接入候选按工作区聚合：同一父目录 ≥2 个项目的收进子菜单，其余平铺
  const groupedCandidates = (() => {
    const byWs = new Map<string, { ws: WorkspaceGroup; projects: CandidateProject[] }>()
    const standalone: CandidateProject[] = []
    for (const p of candidates) {
      const ws = workspaces.find((w) => w.projectRoots.includes(p.root))
      if (!ws) standalone.push(p)
      else {
        const slot = byWs.get(ws.root) ?? { ws, projects: [] }
        slot.projects.push(p)
        byWs.set(ws.root, slot)
      }
    }
    return { groups: [...byWs.values()], standalone }
  })()

  // 选中项是否某工作区分组的子仓（集中式形态：子仓不单独接入）；已接入与否看 manifest 条目（预置 kb/ 桶目录不算已接入）
  const memberWs = workspaces.find((w) => w.projectRoots.includes(selected))
  const onboarded = (detail?.manifest.entries ?? 0) > 0 || (detail?.manifest.curated ?? 0) > 0

  const fleetMenuItems: MenuProps['items'] = [
    {
      key: 'onboarded',
      type: 'group',
      label: `已接入（${fleet.length}）`,
      children: [
        ...fleet.map((p) => {
          const tag = STATUS_TAG[p.status] ?? { color: 'default', text: p.status }
          return {
            key: p.root,
            icon: <FolderOutlined />,
            onClick: () => loadDetail(p.root),
            style: selected === p.root ? { background: '#e6f4ff' } : undefined,
            label: (
              <Space>
                <span>{p.name}</span>
                <Tag color={tag.color}>{tag.text}</Tag>
              </Space>
            ),
          }
        }),
        ...(fleet.length === 0 ? [{ key: 'empty', disabled: true, label: '（还没有已接入的项目）' }] : []),
      ],
    },
    {
      key: 'candidates',
      type: 'group',
      label: `待接入（${candidates.length}）`,
      children: [
        ...groupedCandidates.standalone.map((p) => projectItem({ root: p.root, name: p.name, marker: p.markers[0] })),
        ...groupedCandidates.groups.map(({ ws, projects }) => ({
          key: `ws-${ws.root}`,
          icon: <FolderOpenOutlined />,
          label: (
            <Space>
              <span>{ws.name} 工作区</span>
              <Tag>{projects.length} 仓库</Tag>
            </Space>
          ),
          children: [
            {
              key: `ws-onboard-${ws.root}`,
              icon: <RocketOutlined />,
              onClick: () => loadDetail(ws.root),
              style: selected === ws.root ? { background: '#e6f4ff' } : undefined,
              label: (
                <Space>
                  <span>整体接入（工作区根）</span>
                  <Tag color="processing">集中式</Tag>
                </Space>
              ),
            },
            ...projects.map((p) => projectItem({ root: p.root, name: p.name })),
            {
              key: `ws-gen-${ws.root}`,
              icon: <ThunderboltOutlined />,
              onClick: () => genWorkspace(ws.root),
              label: '生成工作区路由 AGENTS.md',
            },
          ],
        })),
        ...(candidates.length === 0 ? [{ key: 'no-cand', disabled: true, label: '（扫描根下没有发现新项目；可切换扫描根）' }] : []),
      ],
    },
  ]

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Header style={{ background: '#001529', display: 'flex', alignItems: 'center', gap: 16 }}>
        <DeploymentUnitOutlined style={{ color: '#fff', fontSize: 24 }} />
        <Typography.Title level={4} style={{ color: '#fff', margin: 0 }}>
          AIDP 管理台
        </Typography.Title>
        <Typography.Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 12 }}>
          管理员用：项目初始化 / 舰队巡检 / 知识浏览 —— 开发链路零侵入
        </Typography.Text>
        <div style={{ flex: 1 }} />
        <AutoComplete
          style={{ minWidth: 300 }}
          value={rootInput}
          options={roots.map((r) => ({ value: r, label: r }))}
          onChange={setRootInput}
          onSelect={(v) => setRoot(String(v))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && rootInput.trim()) setRoot(rootInput.trim())
          }}
          placeholder="扫描根：下拉选择，或输入任意路径后回车"
        />
      </Header>
      <Layout>
        <Sider width={330} theme="light" style={{ borderRight: '1px solid #f0f0f0', overflow: 'auto' }}>
          <Spin spinning={fleetLoading}>
            <Menu selectable={false} mode="inline" style={{ borderInlineEnd: 'none' }} items={fleetMenuItems} />
          </Spin>
        </Sider>
        <Content style={{ padding: 16 }}>
          {!selected && (
            <Empty description="从左侧「待接入」选择项目开始接入：初始化 → 生成分析工作单 → 交给 AI 会话执行 → 合并生成 kb" />
          )}
          {selected && detailLoading && <Spin />}
          {selected && detail && (
            <Tabs
              defaultActiveKey="overview"
              items={[
                {
                  key: 'overview',
                  label: (
                    <span>
                      <ProjectOutlined /> 概览
                    </span>
                  ),
                  children: (
                    <Space direction="vertical" style={{ width: '100%' }} size="middle">
                      {detail.workspace && (
                        <Alert
                          type="info"
                          showIcon
                          message={`多仓库工作区：${detail.workspace.name}（${detail.workspace.projects.length} 个独立仓库）`}
                          description="集中式接入：根级唯一 AGENTS.md，kb 落工作区根并按子仓分 be/fe 桶，知识基线逐子仓记录；子仓库不放治理文件、不单独接入。"
                        />
                      )}
                      {!onboarded && (
                        <Alert
                          type="info"
                          showIcon
                          message="尚未接入：三步完成 —— ① 初始化 → ② 生成分析工作单并交给 AI 会话（ZCode）执行 → ③ 合并产出生成 kb"
                        />
                      )}
                      {detail.check.status === 'stale' && (
                        <Alert
                          type="error"
                          showIcon
                          message={freshnessAlertText(detail.check).message}
                          description={freshnessAlertText(detail.check).description}
                        />
                      )}
                      {detail.check.status === 'fresh' && <Alert type="success" showIcon message="kb 与源码同步" />}
                      {!!detail.check.retroHits?.length && (
                        <Alert
                          type="warning"
                          showIcon
                          message={`漏判 ${detail.check.retroHits.length} 条：曾判"无需沉淀"的文件现被 kb 引用，建议补核知识覆盖`}
                          description={detail.check.retroHits.slice(0, 10).map((h) => `${h.path}（豁免于 ${h.date.slice(0, 10)}）`).join('\n')}
                        />
                      )}
                      {detail.archive &&
                        detail.archive.total > 0 &&
                        detail.archive.ready + detail.archive.needsAnalysis + detail.archive.drift > 0 && (
                          <Alert
                            type="warning"
                            showIcon
                            message={`归档积压：${detail.archive.ready} 个可销档 · ${detail.archive.needsAnalysis} 个待提炼教训 · ${detail.archive.drift} 个状态漂移`}
                            description="到「归档（docs）」页生成归档工作单，交 AI 会话执行；docs 未入库时删除前需确认。"
                          />
                        )}
                      <Card title="项目身份与编码信息">
                        <Descriptions column={2} size="small" bordered>
                          <Descriptions.Item label="区域">{detail.probe?.areas.join(' + ') ?? '—'}</Descriptions.Item>
                          <Descriptions.Item label="git">
                            {detail.probe?.git.isRepo ? `${detail.probe.git.branch}@${detail.probe.git.head.slice(0, 8)}` : '非 git 仓库'}
                          </Descriptions.Item>
                          <Descriptions.Item label="语言构成" span={2}>
                            {(detail.probe?.languages ?? []).map((l) => `${l.lang}(${l.files})`).join(' · ') || '—'}
                          </Descriptions.Item>
                          <Descriptions.Item label="包清单" span={2}>
                            {(detail.probe?.manifests ?? []).map((m) => `${m.ecosystem}:${m.file}`).join('、') || '—'}
                          </Descriptions.Item>
                          <Descriptions.Item label="kb 条目">{detail.manifest.entries}</Descriptions.Item>
                          <Descriptions.Item label="人工维护(curated)">{detail.manifest.curated}</Descriptions.Item>
                        </Descriptions>
                      </Card>
                      <Card title="管理动作">
                        {memberWs ? (
                          <Alert
                            type="warning"
                            showIcon
                            message={`该仓库是「${memberWs.name} 工作区」的子仓库——集中式形态不单独接入`}
                            description="业务知识与门禁收归工作区根统管；请到工作区根执行整体接入（① 初始化 → ② 分析工作单 → ③ 合并）。"
                            action={
                              <Button size="small" icon={<FolderOpenOutlined />} onClick={() => loadDetail(memberWs.root)}>
                                前往工作区根
                              </Button>
                            }
                          />
                        ) : (
                        <Space wrap>
                          <Button type={!onboarded ? 'primary' : 'default'} icon={<MedicineBoxOutlined />} loading={busy} onClick={() => runAction('init')}>
                            {onboarded
                              ? '初始化（重新探测+门禁）'
                              : detail.workspace
                                ? '① 工作区接入初始化（探测+路由 AGENTS+门禁）'
                                : '① 接入初始化（探测+门禁+docs 种子）'}
                          </Button>
                          <Button icon={<RocketOutlined />} loading={busy} onClick={() => runAction('analyze')}>
                            ② 生成分析工作单（交 AI 会话执行）
                          </Button>
                          <Button icon={<MergeCellsOutlined />} loading={busy} onClick={() => runAction('merge')}>
                            ③ 合并单元产出，生成 kb（完成接入）
                          </Button>
                        </Space>
                        )}
                        {detail.worklists.length > 0 && (
                          <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
                            工作单：{detail.worklists.join('、')}（.aidp/worklists/）
                          </Typography.Paragraph>
                        )}
                      </Card>
                    </Space>
                  ),
                },
                {
                  key: 'kb',
                  label: (
                    <span>
                      <FileTextOutlined /> 知识库（kb）
                    </span>
                  ),
                  children: fileList(detail.kbFiles, `${detail.root}/kb`, '还没有 kb —— 先初始化并生成'),
                },
                {
                  key: 'docs',
                  label: (
                    <span>
                      <FileTextOutlined /> 设计文档（docs）
                    </span>
                  ),
                  children: fileList(detail.docsFiles, `${detail.root}/docs`, '还没有 docs —— 初始化会种下主题登记表与决策日志'),
                },
                {
                  key: 'archive',
                  label: (
                    <span>
                      <DeleteOutlined /> 归档（docs）
                    </span>
                  ),
                  children: <ArchivePanel projectRoot={detail.root} />,
                },
              ]}
            />
          )}
        </Content>
      </Layout>
      {viewer && (
        <Card
          title={viewer.title}
          extra={
            <Button size="small" onClick={() => setViewer(null)}>
              关闭
            </Button>
          }
          style={{ position: 'fixed', right: 24, top: 72, bottom: 24, width: '55%', overflow: 'auto', zIndex: 1000, background: '#fff' }}
        >
          <div className="md-view">
            <ReactMarkdown>{viewer.content}</ReactMarkdown>
          </div>
        </Card>
      )}
    </Layout>
  )
}
