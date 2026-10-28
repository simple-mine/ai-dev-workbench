import { useCallback, useEffect, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import {
  Alert,
  App as AntApp,
  Button,
  Card,
  Descriptions,
  Empty,
  Layout,
  List,
  Menu,
  Select,
  Space,
  Spin,
  Tabs,
  Tag,
  Typography,
} from 'antd'
import {
  FileTextOutlined,
  FolderOutlined,
  MedicineBoxOutlined,
  ProjectOutlined,
  RocketOutlined,
} from '@ant-design/icons'
import {
  FleetProject,
  ProjectDetail,
  getFleet,
  getFile,
  getProject,
  getRoots,
  postAnalyze,
  postInit,
  postMerge,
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

export default function App() {
  const { message, modal } = AntApp.useApp()
  const [roots, setRoots] = useState<string[]>([])
  const [root, setRoot] = useState('')
  const [fleet, setFleet] = useState<FleetProject[]>([])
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
        if (r.roots[0]) setRoot(r.roots[0])
      })
      .catch((e: Error) => message.error(`加载扫描根失败：${e.message}`))
  }, [message])

  const loadFleet = useCallback(
    (r: string) => {
      if (!r) return
      setFleetLoading(true)
      getFleet(r)
        .then((d) => setFleet(d.fleet))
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
          message.success(`初始化完成：门禁 ${r.scaffold['checkScript']}，脚本手架已落位`)
        } else if (kind === 'analyze') {
          const r = await postAnalyze(selected)
          modal.info({
            title: `分析工作单已生成（${r.units.length} 个单元）`,
            content: (
              <div>
                <p>
                  <Typography.Text code>{r.worklistPath}</Typography.Text>
                </p>
                <p>{r.hint}</p>
                <p>单元：{r.units.map((u) => u.id).join('、')}</p>
              </div>
            ),
          })
        } else {
          const r = await postMerge(selected)
          message.success(`合并完成：有效单元 ${r.valid}/${r.total}，写入 ${r.written} 篇，保护 ${r.protected} 篇`)
        }
        loadDetail(selected)
        loadFleet(root)
      } catch (e) {
        message.error((e as Error).message)
      } finally {
        setBusy(false)
      }
    },
    [selected, root, loadDetail, loadFleet, message, modal],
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

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Header style={{ background: '#001529', display: 'flex', alignItems: 'center', gap: 16 }}>
        <Typography.Title level={4} style={{ color: '#fff', margin: 0 }}>
          AIDP 管理台
        </Typography.Title>
        <Typography.Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 12 }}>
          管理员用：项目初始化 / 舰队巡检 / 知识浏览 —— 开发链路零侵入
        </Typography.Text>
        <div style={{ flex: 1 }} />
        <Select
          style={{ minWidth: 280 }}
          value={root}
          onChange={setRoot}
          options={roots.map((r) => ({ value: r, label: r }))}
        />
      </Header>
      <Layout>
        <Sider width={330} theme="light" style={{ borderRight: '1px solid #f0f0f0', overflow: 'auto' }}>
          <Spin spinning={fleetLoading}>
            <Menu selectable={false} mode="inline" style={{ borderInlineEnd: 'none' }}>
              <Menu.ItemGroup key="g" title={`项目（${fleet.length}） · ${root}`}>
                {fleet.map((p) => {
                  const tag = STATUS_TAG[p.status] ?? { color: 'default', text: p.status }
                  return (
                    <Menu.Item
                      key={p.root}
                      icon={<FolderOutlined />}
                      onClick={() => loadDetail(p.root)}
                      style={selected === p.root ? { background: '#e6f4ff' } : undefined}
                    >
                      <Space>
                        <span>{p.name}</span>
                        <Tag color={tag.color}>{tag.text}</Tag>
                      </Space>
                    </Menu.Item>
                  )
                })}
                {fleet.length === 0 && (
                  <Menu.Item key="empty" disabled>
                    （该目录下暂无含 kb 的项目；先在操作里初始化）
                  </Menu.Item>
                )}
              </Menu.ItemGroup>
            </Menu>
          </Spin>
        </Sider>
        <Content style={{ padding: 16 }}>
          {!selected && <Empty description="选择左侧项目查看（管理台只读浏览 + 初始化/分析动作）" />}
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
                      {detail.check.status === 'stale' && (
                        <Alert
                          type="error"
                          showIcon
                          message={`kb 待回写（锚点 ${detail.check.anchor.slice(0, 8)} 起 ${detail.check.relevant.length} 个知识相关变更未同步）`}
                          description={detail.check.relevant.slice(0, 10).map((c) => `${c.status} ${c.path}`).join('\n')}
                        />
                      )}
                      {detail.check.status === 'fresh' && <Alert type="success" showIcon message="kb 与源码同步" />}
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
                        <Space wrap>
                          <Button icon={<MedicineBoxOutlined />} loading={busy} onClick={() => runAction('init')}>
                            初始化（探测+门禁+docs 脚手架）
                          </Button>
                          <Button icon={<RocketOutlined />} loading={busy} onClick={() => runAction('analyze')}>
                            生成分析工作单
                          </Button>
                          <Button loading={busy} onClick={() => runAction('merge')}>
                            合并单元产出并生成 kb
                          </Button>
                        </Space>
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
                  children: fileList(detail.docsFiles, `${detail.root}/docs`, '还没有 docs —— 初始化会种下三件套'),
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
