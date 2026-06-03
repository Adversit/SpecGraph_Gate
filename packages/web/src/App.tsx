import { useEffect } from 'react'
import { useStore } from './store'
import { GraphView } from './GraphView'
import type { RunSummary } from './api'

export function App() {
  const runId = useStore((s) => s.runId)
  const runs = useStore((s) => s.runs)
  const startRunsPoll = useStore((s) => s.startRunsPoll)
  const initTheme = useStore((s) => s.initTheme)
  const loadConfig = useStore((s) => s.loadConfig)
  const current = runs.find((r) => r.runId === runId)

  useEffect(() => {
    initTheme()
    void loadConfig()
    return startRunsPoll()
  }, [startRunsPoll, initTheme, loadConfig])

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">
          SpecGraph <span className="dot">●</span> Gate
        </span>
        {current && (
          <span className="runmeta">
            <code>{current.runId}</code> · {current.source}
          </span>
        )}
        {current && (
          <span className={`badge ${current.runMode}`}>
            {current.runMode === 'interruptible' ? '可中断' : '不可中断'}
          </span>
        )}
        <span className="spacer" />
        <InlineCheckToggle />
        <ReviewButton />
        <InterruptButton />
        <ThemeToggle />
      </header>

      <aside className="side">
        <RunList />
        <CommandPanel />
      </aside>

      <main className="canvas">
        {runId ? <GraphView /> : <div className="empty">从左侧选择一个 Run，或点「注入演示 Run」立即查看效果。</div>}
      </main>

      <section className="detail">
        <NodeDetailPanel />
      </section>

      <footer className="log">
        <ControlLog />
      </footer>
    </div>
  )
}

// ── 历史记录 + 并行总览 ──────────────────────────────────────
function RunList() {
  const runs = useStore((s) => s.runs)
  const runId = useStore((s) => s.runId)
  const selectRun = useStore((s) => s.selectRun)
  return (
    <div className="side-sec">
      <div className="side-h">
        <span>历史 · 并行 Run</span>
        <span className="count">{runs.length}</span>
      </div>
      {runs.length === 0 && <div className="empty" style={{ padding: '4px 0' }}>暂无 Run</div>}
      {runs.map((r) => (
        <RunCard key={r.runId} run={r} active={r.runId === runId} onClick={() => void selectRun(r.runId)} />
      ))}
    </div>
  )
}

function RunCard({ run, active, onClick }: { run: RunSummary; active: boolean; onClick: () => void }) {
  return (
    <button className={`runcard ${active ? 'active' : ''}`} onClick={onClick}>
      <div className="rc-top">
        <span className={`statusdot ${run.status}`} />
        <span className="rc-id">{run.runId}</span>
        <span className="rc-src">{run.source}</span>
      </div>
      <div className="rc-meta">
        <span>
          <b>{run.nodeCount}</b> 节点
        </span>
        <span>
          <b>{run.verifiedCount}</b> 已验证
        </span>
        <span>
          <b>{run.reviewedCount}</b> 已审查
        </span>
      </div>
    </button>
  )
}

// ── 命令管理 ────────────────────────────────────────────────
function CommandPanel() {
  const injectDemo = useStore((s) => s.injectDemo)
  return (
    <div className="side-sec">
      <div className="side-h">
        <span>命令管理</span>
      </div>
      <div className="cmd-row">
        <button className="primary sm" onClick={() => void injectDemo()}>
          注入演示 Run
        </button>
      </div>
      <div className="cmd-hint">
        接入真实命令：启用 <code>specgraph-gate</code> 插件后,新开会话跑 <code>/goal</code>（可中断·HITL）或
        Workflow（只观察），执行轨迹实时出现在左侧。「运行中检查」开关控制是否边跑边查（默认关 = 纯观察）。
      </div>
    </div>
  )
}

// ── 顶栏动作 ────────────────────────────────────────────────
function ThemeToggle() {
  const mode = useStore((s) => s.themeMode)
  const setThemeMode = useStore((s) => s.setThemeMode)
  const opts: Array<['dark' | 'light' | 'auto', string]> = [
    ['light', '☀'],
    ['dark', '☾'],
    ['auto', 'A'],
  ]
  return (
    <span className="seg" title="主题：亮 / 暗 / 跟随系统">
      {opts.map(([m, icon]) => (
        <button key={m} className={mode === m ? 'on' : ''} onClick={() => setThemeMode(m)}>
          {icon}
        </button>
      ))}
    </span>
  )
}

function InlineCheckToggle() {
  const on = useStore((s) => s.inlineCheck)
  const toggle = useStore((s) => s.toggleInlineCheck)
  return (
    <span className={`toggle ${on ? 'on' : ''}`} onClick={() => void toggle()} title="开启后，执行中每次子任务派发都会被判官实时一致性检查（claude -p），不一致反馈主智能体">
      <span className="sw" />
      运行中检查
    </span>
  )
}

function ReviewButton() {
  const runId = useStore((s) => s.runId)
  const reviewing = useStore((s) => s.reviewing)
  const review = useStore((s) => s.review)
  if (!runId) return null
  return (
    <button className="primary" onClick={() => void review()} disabled={reviewing}>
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

// ── 节点详情 ────────────────────────────────────────────────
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
      <Row k="来源" v={String(n.provenance ?? '—')} />
      {typeof n.sourcePrompt === 'string' && <Field k="来源 Prompt" v={n.sourcePrompt} />}
      {typeof n.result === 'string' && <Field k="执行结果" v={n.result} />}
      {canVerify && (
        <button onClick={() => void verifyNode(selectedId)} style={{ margin: '10px 0' }}>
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
                <pre className="v">
                  {r.findings.map((f) => `[${f.severity}] ${f.finding}${f.suggestion ? ` → ${f.suggestion}` : ''}`).join('\n')}
                </pre>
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

// ── HITL / 控制 / 审查事件流 ─────────────────────────────────
function ControlLog() {
  const log = useStore((s) => s.controlLog)
  if (log.length === 0) return <div className="empty">控制事件流（打断 · 内联检测 · 反馈 · 审查结论）</div>
  return (
    <div className="logitems">
      {log.map((p, i) => (
        <span key={i} className={`logitem ${p.type}`}>
          {p.type}
          {'consistent' in p ? `（${p.consistent ? '一致' : '发现差异'}）` : ''}
          {'verdict' in p ? `（${p.verdict}）` : ''}
          {'reason' in p && p.reason ? `：${p.reason}` : ''}
          {'suggestion' in p && p.suggestion ? `：${p.suggestion}` : ''}
        </span>
      ))}
    </div>
  )
}
