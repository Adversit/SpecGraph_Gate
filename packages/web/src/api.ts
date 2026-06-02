import type { GraphSnapshot, GraphPatch, Run, SpecGraphNode, GateReport } from '@specgraph/shared'

const P = 'local'

async function j<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init)
  if (!r.ok) throw new Error(`${r.status} ${url}`)
  return (await r.json()) as T
}

export const getRuns = () => j<{ runs: Run[] }>(`/api/projects/${P}/runs`).then((x) => x.runs)
export const getSnapshot = (runId: string) => j<GraphSnapshot>(`/api/projects/${P}/graph?runId=${encodeURIComponent(runId)}`)
export interface Experience {
  summaryId: string
  principle: string
  addedConstraints: string[]
  problemSource: string
  conclusion: string
  reusableTo?: string
}
export interface NodeDetailDto {
  node: SpecGraphNode
  evidence: Array<{ evidenceId: string; kind: string; payload: string }>
  gateReports: GateReport[]
  experience?: Experience
}
export const getNodeDetail = (runId: string, nodeId: string) =>
  j<NodeDetailDto>(`/api/projects/${P}/nodes/${encodeURIComponent(nodeId)}?runId=${encodeURIComponent(runId)}`)
export const reviewRun = (runId: string) =>
  j<{ reports: GateReport[] }>(`/api/projects/${P}/review?runId=${encodeURIComponent(runId)}`, { method: 'POST' }).then((x) => x.reports)
export const verifyNode = (runId: string, nodeId: string) =>
  j<{ verified: boolean; experience?: Experience }>(
    `/api/projects/${P}/nodes/${encodeURIComponent(nodeId)}/verify?runId=${encodeURIComponent(runId)}`,
    { method: 'POST' },
  )
export const getReport = (runId: string) => j<unknown>(`/api/projects/${P}/report?runId=${encodeURIComponent(runId)}`)
export const interruptRun = (runId: string) =>
  fetch(`/api/projects/${P}/runs/${encodeURIComponent(runId)}/interrupt`, { method: 'POST' })

/** 打开 SSE：先收 snapshot 事件，再收增量 Patch。返回关闭函数。 */
export function openStream(
  runId: string,
  onSnapshot: (s: GraphSnapshot | null) => void,
  onPatch: (p: GraphPatch) => void,
): () => void {
  const es = new EventSource(`/api/projects/${P}/events/stream?runId=${encodeURIComponent(runId)}`)
  es.addEventListener('snapshot', (e) => onSnapshot(JSON.parse((e as MessageEvent).data)))
  es.onmessage = (e) => onPatch(JSON.parse(e.data))
  return () => es.close()
}
