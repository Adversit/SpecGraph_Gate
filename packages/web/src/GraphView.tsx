import { ReactFlow, Background, Controls, MiniMap, type Node, type Edge } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import type { NodeStatus, NodeType } from '@specgraph/shared'
import { useStore } from './store'
import { layout } from './layout'

// 状态 → 状态色（只用作边框/信号，主题感知的底色走 .sg-node CSS，明暗都清晰）
const STATUS_COLOR: Record<NodeStatus, string> = {
  pending: '#9aa1ab',
  running: '#4d9fff',
  completed: '#d98b1e',
  verified: '#3fb950',
  needs_rework: '#f0506a',
  needs_recheck: '#a371ff',
  blocked: '#f0506a',
  skipped: '#9aa1ab',
  deprecated: '#9aa1ab',
}
const DIM = new Set<NodeStatus>(['pending', 'skipped', 'deprecated'])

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

  const theme = useStore((s) => s.resolvedTheme)
  const edgeStroke = theme === 'light' ? '#c4c8cf' : '#34363b'

  const pos = layout(nodes)
  const rfNodes: Node[] = nodes.map((n) => {
    const color = STATUS_COLOR[n.status]
    const flashed = flash.has(n.id)
    // provenance：原始任务实线，SpecGraph 派生虚线 + 角标（前端报告 §3.3）
    const derived = n.provenance === 'derived'
    const label = `${derived ? '⌁ 派生 · ' : ''}${TYPE_LABEL[n.type]}  ${n.label}`
    return {
      id: n.id,
      position: pos[n.id] ?? { x: 0, y: 0 },
      data: { label },
      className: `sg-node${n.status === 'running' ? ' running' : ''}`,
      style: {
        borderWidth: 1.6,
        borderStyle: derived ? 'dashed' : 'solid',
        borderColor: flashed ? 'var(--acc)' : color,
        opacity: DIM.has(n.status) ? 0.5 : 1,
        ...(flashed ? { boxShadow: '0 0 0 3px var(--flash)' } : {}),
      },
    }
  })

  const rfEdges: Edge[] = edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.type === 'belongs_to' ? undefined : e.type,
    animated: e.type === 'affects' || e.type === 'conflicts_with',
    style: { stroke: e.type === 'conflicts_with' ? '#f0506a' : edgeStroke },
  }))

  return (
    <ReactFlow
      nodes={rfNodes}
      edges={rfEdges}
      onNodeClick={(_, n) => void selectNode(n.id)}
      fitView
      proOptions={{ hideAttribution: true }}
    >
      <Background color={theme === 'light' ? '#e7e9ed' : '#1b1c1f'} gap={18} />
      <Controls />
      <MiniMap
        pannable
        zoomable
        style={{ background: theme === 'light' ? '#eef0f3' : '#0d0e10' }}
        maskColor={theme === 'light' ? 'rgba(240,242,245,0.6)' : 'rgba(8,9,10,0.7)'}
        nodeColor={theme === 'light' ? '#cbd0d8' : '#2a2c31'}
      />
    </ReactFlow>
  )
}
