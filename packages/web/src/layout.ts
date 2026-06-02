import type { SpecGraphNode, AtomicTaskNode } from '@specgraph/shared'

export type Pos = { x: number; y: number }

/** 朴素分层布局：root 顶部、phase 一行、atomic 在所属 phase 下。服务端无布局时用它。 */
export function layout(nodes: SpecGraphNode[]): Record<string, Pos> {
  const pos: Record<string, Pos> = {}

  const root = nodes.find((n) => n.type === 'root_intent')
  if (root) pos[root.id] = { x: 0, y: 0 }

  const phases = nodes.filter((n) => n.type === 'phase')
  phases.forEach((p, i) => {
    pos[p.id] = { x: i * 340 - ((phases.length - 1) * 340) / 2, y: 150 }
  })

  const byPhase = new Map<string, AtomicTaskNode[]>()
  for (const n of nodes) {
    if (n.type === 'atomic_task') {
      const pid = n.phaseId
      const arr = byPhase.get(pid) ?? []
      arr.push(n)
      byPhase.set(pid, arr)
    }
  }
  for (const [pid, list] of byPhase) {
    const base = pos[pid] ?? { x: 0, y: 150 }
    list.forEach((n, j) => {
      pos[n.id] = { x: base.x + (j - (list.length - 1) / 2) * 200, y: base.y + 150 }
    })
  }

  let k = 0
  for (const n of nodes) {
    if (!pos[n.id]) pos[n.id] = { x: k++ * 200, y: 460 }
  }
  return pos
}
