import { useEffect } from 'react'
import { useStore } from './store'
import { GraphView } from './GraphView'

export function App() {
  const runs = useStore((s) => s.runs)
  const runId = useStore((s) => s.runId)
  const loadRuns = useStore((s) => s.loadRuns)
  const selectRun = useStore((s) => s.selectRun)

  useEffect(() => {
    void loadRuns()
  }, [loadRuns])

  const current = runs.find((r) => r.runId === runId)

  return (
    <div className="app">
      <header className="topbar">
        <strong>SpecGraph Gate</strong>
        <select value={runId ?? ''} onChange={(e) => void selectRun(e.target.value)}>
          <option value="" disabled>
            选择一个 Run…
          </option>
          {runs.map((r) => (
            <option key={r.runId} value={r.runId}>
              {r.runId}（{r.source}）
            </option>
          ))}
        </select>
        {current && (
          <span className={`badge ${current.runMode}`}>
            {current.runMode === 'interruptible' ? '可中断' : '不可中断'} · {current.status}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <button onClick={() => void loadRuns()}>刷新 Run</button>
        <ReviewButton />
        <InterruptButton />
      </header>

      <main className="canvas">
        {runId ? <GraphView /> : <div className="empty">先选择一个 Run（先启动 server 并接入一次执行）</div>}
      </main>

      <aside className="detail">
        <NodeDetailPanel />
      </aside>

      <footer className="log">
        <ControlLog />
      </footer>
    </div>
  )
}

function ReviewButton() {
  const runId = useStore((s) => s.runId)
  const reviewing = useStore((s) => s.reviewing)
  const review = useStore((s) => s.review)
  if (!runId) return null
  return (
    <button onClick={() => void review()} disabled={reviewing}>
      {reviewing ? '审查中…' : '运行一致性审查'}
    </button>
  )
}

function InterruptButton() {
  const runs = useStore((s) => s.runs)
  const runId = useStore((s) => s.runId)
  const interrupt = useStore((s) => s.interrupt)
  const current = runs.find((r) => r.runId === runId)
  if (!current || current.runMode !== 'interruptible') return null
  return (
    <button className="danger" onClick={() => void interrupt()} disabled={current.status !== 'active'}>
      强制打断
    </button>
  )
}

function NodeDetailPanel() {
  const detail = useStore((s) => s.detail)
  const selectedId = useStore((s) => s.selectedId)
  const verifyNode = useStore((s) => s.verifyNode)
  if (!selectedId) return <div className="empty">点击节点查看详情</div>
  if (!detail) return <div className="empty">加载中…</div>
  const n = detail.node as unknown as Record<string, unknown>
  const canVerify = n.type === 'atomic_task' && n.status !== 'verified'
  return (
    <div>
      <h3>{String(n.label ?? selectedId)}</h3>
      <Row k="类型" v={String(n.type)} />
      <Row k="状态" v={String(n.status)} />
      {typeof n.sourcePrompt === 'string' && <Field k="来源 Prompt" v={n.sourcePrompt} />}
      {typeof n.result === 'string' && <Field k="执行结果" v={n.result} />}
      {canVerify && (
        <button onClick={() => void verifyNode(selectedId)} style={{ margin: '8px 0' }}>
          验证（写回经验）
        </button>
      )}
      {detail.gateReports.length > 0 && (
        <>
          <h4>审查结论（{detail.gateReports.length}）</h4>
          {detail.gateReports.map((r) => (
            <div key={r.reportId} className={`field gate ${r.verdict}`}>
              <div className="k">
                {r.kind} · {r.verdict}
              </div>
              {r.findings.length > 0 && (
                <pre className="v">{r.findings.map((f) => `[${f.severity}] ${f.finding}${f.suggestion ? ` → ${f.suggestion}` : ''}`).join('\n')}</pre>
              )}
            </div>
          ))}
        </>
      )}
      <h4>证据（{detail.evidence.length}）</h4>
      {detail.evidence.map((e) => (
        <Field key={e.evidenceId} k={e.kind} v={e.payload} />
      ))}
      {detail.experience && (
        <>
          <h4>经验摘要（方法论）</h4>
          <Field k="① 处理原则" v={detail.experience.principle} />
          {detail.experience.addedConstraints.length > 0 && (
            <Field k="加了哪些约束" v={detail.experience.addedConstraints.join('\n')} />
          )}
          <Field k="② 问题来源/表现" v={detail.experience.problemSource} />
          <Field k="结论" v={detail.experience.conclusion} />
          {detail.experience.reusableTo && <Field k="可复用到" v={detail.experience.reusableTo} />}
        </>
      )}
    </div>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="row">
      <span className="k">{k}</span>
      <span className="v">{v}</span>
    </div>
  )
}
function Field({ k, v }: { k: string; v: string }) {
  return (
    <div className="field">
      <div className="k">{k}</div>
      <pre className="v">{v}</pre>
    </div>
  )
}

function ControlLog() {
  const log = useStore((s) => s.controlLog)
  if (log.length === 0) return <div className="empty">HITL / 控制事件流（打断 · 内联检测 · 反馈）</div>
  return (
    <div className="logitems">
      {log.map((p, i) => (
        <span key={i} className={`logitem ${p.type}`}>
          {p.type}
          {'consistent' in p ? `（${p.consistent ? '一致' : '发现差异'}）` : ''}
          {'reason' in p && p.reason ? `：${p.reason}` : ''}
          {'suggestion' in p && p.suggestion ? `：${p.suggestion}` : ''}
        </span>
      ))}
    </div>
  )
}
