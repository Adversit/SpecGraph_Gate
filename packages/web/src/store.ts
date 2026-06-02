import { create } from 'zustand'
import type { GraphSnapshot, GraphPatch, SpecGraphNode, SpecGraphEdge, Run } from '@specgraph/shared'
import * as api from './api'

export type NodeDetail = api.NodeDetailDto

interface State {
  runs: Run[]
  runId?: string
  nodes: SpecGraphNode[]
  edges: SpecGraphEdge[]
  version: number
  controlLog: GraphPatch[]
  flashIds: Set<string> // 刚变更的节点，用于高亮
  selectedId?: string
  detail?: NodeDetail
  close?: () => void

  loadRuns: () => Promise<void>
  selectRun: (runId: string) => Promise<void>
  applyPatch: (p: GraphPatch) => void
  setSnapshot: (s: GraphSnapshot | null) => void
  selectNode: (id: string) => Promise<void>
  interrupt: () => Promise<void>
  verifyNode: (id: string) => Promise<void>
  review: () => Promise<void>
  reviewing: boolean
}

export const useStore = create<State>((set, get) => ({
  runs: [],
  nodes: [],
  edges: [],
  version: 0,
  controlLog: [],
  flashIds: new Set(),
  reviewing: false,

  async loadRuns() {
    set({ runs: await api.getRuns() })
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
}))
