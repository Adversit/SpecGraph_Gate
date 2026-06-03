import { create } from 'zustand'
import type { GraphSnapshot, GraphPatch, SpecGraphNode, SpecGraphEdge } from '@specgraph/shared'
import * as api from './api'

export type NodeDetail = api.NodeDetailDto

interface State {
  runs: api.RunSummary[]
  runId?: string
  nodes: SpecGraphNode[]
  edges: SpecGraphEdge[]
  version: number
  controlLog: GraphPatch[]
  flashIds: Set<string> // 刚变更的节点，用于高亮
  selectedId?: string
  detail?: NodeDetail
  close?: () => void
  pollHandle?: ReturnType<typeof setInterval>

  themeMode: 'dark' | 'light' | 'auto'
  resolvedTheme: 'dark' | 'light'
  inlineCheck: boolean

  initTheme: () => void
  setThemeMode: (m: 'dark' | 'light' | 'auto') => void
  loadConfig: () => Promise<void>
  toggleInlineCheck: () => Promise<void>
  loadRuns: () => Promise<void>
  startRunsPoll: () => () => void
  selectRun: (runId: string) => Promise<void>
  applyPatch: (p: GraphPatch) => void
  setSnapshot: (s: GraphSnapshot | null) => void
  selectNode: (id: string) => Promise<void>
  interrupt: () => Promise<void>
  verifyNode: (id: string) => Promise<void>
  review: () => Promise<void>
  reviewing: boolean
  injectDemo: () => Promise<void>
}

const mql = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: light)') : null
const resolveTheme = (m: 'dark' | 'light' | 'auto'): 'dark' | 'light' =>
  m === 'auto' ? (mql?.matches ? 'light' : 'dark') : m

export const useStore = create<State>((set, get) => ({
  runs: [],
  nodes: [],
  edges: [],
  version: 0,
  controlLog: [],
  flashIds: new Set(),
  reviewing: false,
  themeMode: 'dark',
  resolvedTheme: 'dark',
  inlineCheck: false,

  initTheme() {
    const saved = (localStorage.getItem('sg-theme') as 'dark' | 'light' | 'auto' | null) ?? 'dark'
    get().setThemeMode(saved)
    mql?.addEventListener('change', () => {
      if (get().themeMode === 'auto') get().setThemeMode('auto')
    })
  },

  setThemeMode(m) {
    const resolved = resolveTheme(m)
    document.documentElement.dataset.theme = resolved
    localStorage.setItem('sg-theme', m)
    set({ themeMode: m, resolvedTheme: resolved })
  },

  async loadConfig() {
    try {
      const c = await api.getConfig()
      set({ inlineCheck: c.inlineCheckEnabled })
    } catch {
      /* server 可能未起，忽略 */
    }
  },

  async toggleInlineCheck() {
    try {
      const c = await api.setConfig(!get().inlineCheck)
      set({ inlineCheck: c.inlineCheckEnabled })
    } catch (e) {
      console.error('切换运行中检查失败', e)
    }
  },

  async loadRuns() {
    try {
      set({ runs: await api.getRuns() })
    } catch (e) {
      console.error('加载 Run 列表失败', e)
    }
  },

  /** 轮询 Run 列表 —— 让历史侧栏对「并行进行中的多个 Run」做实时总览。返回停止函数。 */
  startRunsPoll() {
    const existing = get().pollHandle
    if (existing) clearInterval(existing)
    void get().loadRuns()
    const h = setInterval(() => void get().loadRuns(), 3000)
    set({ pollHandle: h })
    return () => {
      clearInterval(h)
      set({ pollHandle: undefined })
    }
  },

  async selectRun(runId) {
    get().close?.()
    set({ runId, nodes: [], edges: [], version: 0, controlLog: [], selectedId: undefined, detail: undefined })
    const close = api.openStream(runId, (s) => get().setSnapshot(s), (p) => get().applyPatch(p))
    set({ close })
  },

  setSnapshot(s) {
    if (!s) return
    set({ nodes: s.nodes, edges: s.edges, version: s.graphVersion })
  },

  applyPatch(p) {
    const s = get()
    let nodes = s.nodes
    let edges = s.edges
    const flash = new Set<string>()
    switch (p.type) {
      case 'node_added':
        nodes = [...nodes, p.node]
        flash.add(p.node.id)
        break
      case 'node_updated':
        nodes = nodes.map((n) => (n.id === p.nodeId ? ({ ...n, ...p.changes } as SpecGraphNode) : n))
        flash.add(p.nodeId)
        break
      case 'node_deprecated':
        nodes = nodes.map((n) => (n.id === p.nodeId ? ({ ...n, status: 'deprecated' } as SpecGraphNode) : n))
        flash.add(p.nodeId)
        break
      case 'edge_added':
        if (!edges.some((e) => e.id === p.edge.id)) edges = [...edges, p.edge]
        break
      case 'edge_removed':
        edges = edges.filter((e) => e.id !== p.edgeId)
        break
      case 'run_interrupted':
      case 'inline_check_started':
      case 'inline_check_result':
      case 'feedback_sent':
      case 'gate_completed':
        set({ controlLog: [...s.controlLog, p].slice(-50) })
        if ('nodeId' in p) flash.add(p.nodeId)
        break
      default:
        break
    }
    // 只在本 Patch 真的高亮了节点时更新 flashIds —— 否则同一 SSE 突发里的
    // edge_added 等会把前一个节点的高亮清掉（闪烁/丢高亮）。
    set(flash.size ? { nodes, edges, version: p.graphVersion, flashIds: flash } : { nodes, edges, version: p.graphVersion })
    // 若详情面板正看着被更新的节点，刷新
    if (s.selectedId && 'nodeId' in p && p.nodeId === s.selectedId) void get().selectNode(s.selectedId)
  },

  async selectNode(id) {
    const runId = get().runId
    if (!runId) return
    set({ selectedId: id })
    try {
      set({ detail: await api.getNodeDetail(runId, id) })
    } catch (e) {
      console.error('加载节点详情失败', e)
      set({ detail: undefined })
    }
  },

  async interrupt() {
    const runId = get().runId
    if (runId) await api.interruptRun(runId)
  },

  async verifyNode(id) {
    const runId = get().runId
    if (!runId) return
    try {
      await api.verifyNode(runId, id) // 状态变更经 SSE 自动回流到图
    } catch (e) {
      console.error('验证节点失败', e)
    }
    await get().selectNode(id) // 刷新详情（经验/状态）
  },

  async review() {
    const runId = get().runId
    if (!runId || get().reviewing) return
    set({ reviewing: true })
    try {
      await api.reviewRun(runId) // 结论经 SSE（gate_completed）回流；详情面板取 gateReports
      const sel = get().selectedId
      if (sel) await get().selectNode(sel)
    } catch (e) {
      console.error('运行审查失败', e)
    } finally {
      set({ reviewing: false })
    }
  },

  /** 本地演示：注入一段 /goal 式多子任务执行，立刻能看到图（无需真实 hook）。 */
  async injectDemo() {
    const runId = `demo-${Date.now().toString(36)}`
    try {
      // 演示用 generic 来源：raw 直接是 EventCore[]（goal 来源走 hook 归一化，不收 EventCore）。
      await api.ingest(runId, 'generic', '构建带鉴权的登录功能', [
        { type: 'phase_started', phaseId: `${runId}-p1`, title: '开发实现' },
        { type: 'subagent_started', taskId: `${runId}-t1`, phaseId: `${runId}-p1`, prompt: '实现登录后端 API（含 JWT 鉴权）', agentName: 'backend' },
        { type: 'subagent_started', taskId: `${runId}-t2`, phaseId: `${runId}-p1`, prompt: '实现登录前端表单并对接接口', agentName: 'frontend' },
        { type: 'file_changed', taskId: `${runId}-t1`, path: 'server/auth.ts', changeKind: 'add' },
        { type: 'test_run', taskId: `${runId}-t1`, command: 'vitest auth', passed: true, log: 'auth.spec ✓ 4 passed' },
        { type: 'subagent_finished', taskId: `${runId}-t1`, result: '登录 API 完成，返回 { token, user }', ok: true },
        { type: 'subagent_finished', taskId: `${runId}-t2`, result: '登录表单完成，提交字段 { email, password }', ok: true },
      ])
      await get().loadRuns()
      await get().selectRun(runId)
    } catch (e) {
      console.error('注入演示失败', e)
    }
  },
}))
