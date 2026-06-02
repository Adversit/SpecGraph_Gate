import { ReactFlow, Background, Controls, MiniMap, type Node, type Edge } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { NodeStatus, NodeType } from '@specgraph/shared'
import { useStore } from './store'
import { layout } from './layout'

// 状态 → 配色（对应前端选型报告 §3.3 视觉规则）
const STATUS: Record<NodeStatus, { bg: string; border: string; opacity: number }> = {
  pending: { bg: '#2a2a35', border: '#555', opacity: 0.5 },
  running: { bg: '#1e3a5f', border: '#89b4fa', opacity: 1 },
  completed: { bg: '#3d3a1e', border: '#f9e2af', opacity: 1 },
  verified: { bg: '#1e3d28', border: '#a6e3a1', opacity: 1 },
  needs_rework: { bg: '#4a1e26', border: '#f38ba8', opacity: 1 },
  needs_recheck: { bg: '#3a2a4a', border: '#cba6f7', opacity: 1 },
  blocked: { bg: '#5a1620', border: '#f38ba8', opacity: 1 },
  skipped: { bg: '#26262e', border: '#555', opacity: 0.45 },
  deprecated: { bg: '#1e1e24', border: '#444', opacity: 0.3 },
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
        color: '#e6e6e6',
        border: `2px ${derived ? 'dashed' : 'solid'} ${flashed ? '#ffd866' : c.border}`,
        borderRadius: 8,
        fontSize: 12,
        opacity: c.opacity,
        width: 180,
        boxShadow: flashed ? '0 0 0 3px rgba(255,216,102,0.4)' : 'none',
      },
    }
  })

  const rfEdges: Edge[] = edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.type === 'belongs_to' ? undefined : e.type,
    animated: e.type === 'affects' || e.type === 'conflicts_with',
    style: { stroke: e.type === 'conflicts_with' ? '#f38ba8' : '#666' },
  }))

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      onNodeClick={(_, n) => void selectNode(n.id)}
      fitView
      proOptions={{ hideAttribution: true }}
    >
      <Background color="#333" />
      <Controls />
      <MiniMap pannable zoomable style={{ background: '#11151c' }} />
    </ReactFlow>
  )
}
