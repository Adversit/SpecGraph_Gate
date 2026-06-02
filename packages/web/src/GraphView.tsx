import { ReactFlow, Background, Controls, MiniMap, type Node, type Edge } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { NodeStatus, NodeType } from '@specgraph/shared'
import { useStore } from './store'
import { layout } from './layout'

// 状态 → 配色（Linear 暗色系统：near-black 底 + 状态色边，前端报告 §3.3）
const STATUS: Record<NodeStatus, { bg: string; border: string; opacity: number }> = {
  pending: { bg: '#191a1b', border: '#3e3e44', opacity: 0.6 },
  running: { bg: '#13233a', border: '#58a6ff', opacity: 1 },
  completed: { bg: '#2a2618', border: '#d29922', opacity: 1 },
  verified: { bg: '#142a1b', border: '#3fb950', opacity: 1 },
  needs_rework: { bg: '#34161c', border: '#f85149', opacity: 1 },
  needs_recheck: { bg: '#241a34', border: '#bc8cff', opacity: 1 },
  blocked: { bg: '#3a121a', border: '#f85149', opacity: 1 },
  skipped: { bg: '#191a1b', border: '#3e3e44', opacity: 0.5 },
  deprecated: { bg: '#0f1011', border: '#2a2a30', opacity: 0.3 },
}

const TYPE_LABEL: Record<NodeType, string> = {
  root_intent: '🎯 根目标',
  phase: '▣ 阶段',
  atomic_task: '● 任务',
  evidence: '证据',
  gate_report: 'Gate',
  experience: '经验',
}

export function GraphView() {
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const flash = useStore((s) => s.flashIds)
  const selectNode = useStore((s) => s.selectNode)

  const pos = layout(nodes)
  const rfNodes: Node[] = nodes.map((n) => {
    const c = STATUS[n.status]
    const flashed = flash.has(n.id)
    // provenance：原始任务实线，SpecGraph 派生虚线 + 角标（前端报告 §3.3）
    const derived = n.provenance === 'derived'
    const label = `${derived ? '⌁ 派生 · ' : ''}${TYPE_LABEL[n.type]}  ${n.label}`
    return {
      id: n.id,
      position: pos[n.id] ?? { x: 0, y: 0 },
      data: { label },
      style: {
        background: c.bg,
        color: '#f7f8f8',
        border: `1.5px ${derived ? 'dashed' : 'solid'} ${flashed ? '#7170ff' : c.border}`,
        borderRadius: 8,
        fontSize: 12,
        fontWeight: 510,
        padding: '8px 10px',
        opacity: c.opacity,
        width: 184,
        boxShadow: flashed ? '0 0 0 3px rgba(113,112,255,0.35)' : '0 1px 3px rgba(0,0,0,0.4)',
      },
    }
  })

  const rfEdges: Edge[] = edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.type === 'belongs_to' ? undefined : e.type,
    animated: e.type === 'affects' || e.type === 'conflicts_with',
    style: { stroke: e.type === 'conflicts_with' ? '#f85149' : '#3e3e44' },
  }))

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      onNodeClick={(_, n) => void selectNode(n.id)}
      fitView
      proOptions={{ hideAttribution: true }}
    >
      <Background color="#1a1b1d" gap={18} />
      <Controls />
      <MiniMap pannable zoomable style={{ background: '#0f1011' }} maskColor="rgba(8,9,10,0.7)" nodeColor="#28282c" />
    </ReactFlow>
  )
}
