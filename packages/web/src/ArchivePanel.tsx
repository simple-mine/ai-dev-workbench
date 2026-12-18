import { useCallback, useEffect, useState } from 'react'
import { Alert, App as AntApp, Button, Card, Col, Empty, List, Row, Space, Statistic, Table, Tag, Typography } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { CheckCircleOutlined, FileSearchOutlined, ReloadOutlined } from '@ant-design/icons'
import {
  ArchiveCandidate,
  ArchiveIssue,
  ArchiveReport,
  ArchiveVerifyResult,
  getArchive,
  postArchiveVerify,
  postArchiveWorklist,
} from './api.js'

const VERDICT: Record<string, { color: string; text: string }> = {
  ready: { color: 'green', text: '可销档' },
  'needs-analysis': { color: 'orange', text: '待提炼教训' },
  drift: { color: 'red', text: '状态漂移' },
  active: { color: 'default', text: '处理中' },
}

function issueList(issues: ArchiveIssue[]) {
  return (
    <List
      size="small"
      dataSource={issues}
      renderItem={(i) => (
        <List.Item>
          <Space direction="vertical" size={0}>
            <Typography.Text type={i.severity === 'error' ? 'danger' : 'warning'}>
              {i.severity === 'error' ? '✗' : '!'} {i.code} · {i.path}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {i.message}
            </Typography.Text>
          </Space>
        </List.Item>
      )}
    />
  )
}

/** 归档巡检面板：只读扫描 + 生成工作单（交 AI 会话）+ 验收；工作台不写 docs/kb、不删目录 */
export default function ArchivePanel({ projectRoot }: { projectRoot: string }) {
  const { message, modal } = AntApp.useApp()
  const [report, setReport] = useState<ArchiveReport | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [verify, setVerify] = useState<ArchiveVerifyResult | null>(null)

  const load = useCallback(() => {
    setLoading(true)
    getArchive(projectRoot)
      .then((r) => {
        setReport(r)
        setVerify(null)
      })
      .catch((e: Error) => message.error(e.message))
      .finally(() => setLoading(false))
  }, [projectRoot, message])

  useEffect(() => {
    load()
  }, [load])

  const genWorklist = async () => {
    setBusy(true)
    try {
      const r = await postArchiveWorklist(projectRoot)
      modal.info({
        title: `归档工作单已生成（待处理 ${r.candidates.length} 个）`,
        width: 680,
        content: (
          <div>
            <p>
              下一步：在 <b>ZCode（或其他 AI 会话）中打开该项目</b>，粘贴这段提示词让它执行：
            </p>
            <Typography.Paragraph
              copyable={{ text: r.prompt, tooltips: ['复制提示词', '已复制'] }}
              style={{ background: '#f6f8fa', padding: 12, borderRadius: 6, whiteSpace: 'pre-wrap', fontSize: 12 }}
            >
              {r.prompt}
            </Typography.Paragraph>
            <p>
              <Typography.Text type="secondary">工作单：{r.worklistPath}</Typography.Text>
            </p>
            <p>
              <Typography.Text type="secondary">{r.hint}</Typography.Text>
            </p>
          </div>
        ),
      })
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const runVerify = async () => {
    setBusy(true)
    try {
      const r = await postArchiveVerify(projectRoot)
      setVerify(r)
      if (r.ok) message.success(`归档验收通过（warning ${r.summary.warnings}）`)
      else message.error(`归档验收未通过：${r.summary.errors} 个 error`)
    } catch (e) {
      message.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!report && loading) return <Card loading />
  if (!report) return <Empty description="无法加载归档报告" />
  if (report.summary.total === 0) return <Empty description="没有 docs/bug 缺陷目录（未使用缺陷文档体系）" />

  const todo = report.candidates.filter((c) => c.verdict !== 'active')
  const columns: ColumnsType<ArchiveCandidate> = [
    {
      title: '目录',
      dataIndex: 'dir',
      width: 300,
      render: (v: string) => (
        <Typography.Text code style={{ fontSize: 12 }}>
          {v}
        </Typography.Text>
      ),
    },
    { title: '主题', dataIndex: 'title', width: 260, ellipsis: true },
    { title: '状态', dataIndex: 'status', width: 80, render: (v: string) => <Tag>{v}</Tag> },
    {
      title: '判定',
      dataIndex: 'verdict',
      width: 110,
      render: (v: string) => {
        const t = VERDICT[v] ?? { color: 'default', text: v }
        return <Tag color={t.color}>{t.text}</Tag>
      },
    },
    {
      title: '教训证据',
      width: 140,
      render: (_, r) => {
        const parts: string[] = []
        if (r.lessonWritten) parts.push('已回写')
        if (r.lessonRefs.length > 0) parts.push(`回链 ${r.lessonRefs.length}`)
        if (r.oneOff) parts.push('一次性')
        if (r.pendingLesson) parts.push('待转正')
        return parts.length > 0 ? parts.join(' · ') : <Typography.Text type="secondary">无</Typography.Text>
      },
    },
    { title: '活跃表', dataIndex: 'inPanel', width: 80, render: (v: boolean) => (v ? '有行' : '已移出') },
    { title: '判定原因', dataIndex: 'reasons', width: 260, ellipsis: true, render: (v: string[]) => (v.length > 0 ? v.join('；') : '—') },
  ]

  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      <Alert
        type={report.docsTracked ? 'info' : 'warning'}
        showIcon
        message={report.docsTracked ? 'docs 已入库：删除可由 git 恢复' : 'docs 本地维护未入库：删除不可逆，销档前必须确认拟删清单'}
        description={`活跃面板 ${report.panel.activeRows} 行；扫描 ${report.summary.total} 个缺陷目录（done ${report.summary.done} / open ${report.summary.open}）。`}
      />
      <Row gutter={12}>
        <Col span={4}>
          <Card size="small">
            <Statistic title="可销档" value={report.summary.ready} valueStyle={{ color: '#3f8600' }} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="待提炼教训" value={report.summary.needsAnalysis} valueStyle={{ color: '#d46b08' }} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="状态漂移" value={report.summary.drift} valueStyle={{ color: '#cf1322' }} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="已销档" value={report.summary.archived} />
          </Card>
        </Col>
        <Col span={4}>
          <Card size="small">
            <Statistic title="异常" value={report.summary.errors + report.summary.warnings} valueStyle={{ color: report.summary.errors > 0 ? '#cf1322' : undefined }} />
          </Card>
        </Col>
      </Row>
      <Space wrap>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={load}>
          刷新扫描
        </Button>
        <Button type="primary" icon={<FileSearchOutlined />} loading={busy} onClick={genWorklist}>
          生成归档工作单（交 AI 会话）
        </Button>
        <Button icon={<CheckCircleOutlined />} loading={busy} onClick={runVerify}>
          验收归档结果
        </Button>
      </Space>
      {verify && (
        <Alert
          type={verify.ok ? 'success' : 'error'}
          showIcon
          message={verify.ok ? `验收通过（warning ${verify.summary.warnings}）` : `验收未通过：${verify.summary.errors} 个 error`}
          description={verify.issues.length > 0 ? issueList(verify.issues) : undefined}
        />
      )}
      <Card title={`待处理候选（${todo.length}）`} size="small">
        <Table rowKey="dir" size="small" loading={loading} columns={columns} dataSource={todo} pagination={false} scroll={{ x: 1230 }} />
      </Card>
      <Card title={`问题（${report.issues.length}）`} size="small">
        {report.issues.length > 0 ? issueList(report.issues) : <Typography.Text type="secondary">无</Typography.Text>}
      </Card>
      {report.archived.length > 0 && (
        <Card title={`已销档（${report.archived.length}）`} size="small">
          <List
            size="small"
            dataSource={report.archived}
            renderItem={(a) => (
              <List.Item>
                <Space direction="vertical" size={0}>
                  <Typography.Text code style={{ fontSize: 12 }}>
                    {a.dir}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    回链：{a.lessonRefs.map((r) => r.file).join('、')}
                  </Typography.Text>
                </Space>
              </List.Item>
            )}
          />
        </Card>
      )}
    </Space>
  )
}