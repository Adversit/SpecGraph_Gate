# SpecGraph Gate

复杂多智能体任务的**执行可视化与一致性增强层**。实时观察 AI（`/goal`、GlideCode teams、Claude Code Workflow）把任务 fan-out 给多个子智能体的执行轨迹，画成任务图；对可中断场景提供 Human-in-the-loop 一致性闸门。

> **终极目标 = 一致性检查**，护城河在**图层（关联 Related + 父目标 Parent）**——「并行子任务接口对不对得上、合起来还撑不撑得住原始目的」，这类判断需要"看到整张图"，是单步 workflow 验证做不好的。**图形化人审是第二亮点**（让人在环路实时审查/纠偏）；两者是同一张图的两张脸。审查侧用"确定性编排 + scoped 审查子智能体"，**不设持全图的 LLM 主**，自身也贯彻"减上下文冗余"。

> 产品/设计文档见 [`docs/`](./docs)：PRD、前端选型报告、技术架构与数据契约、MVP 执行计划、**系统图解（mermaid + ASCII）**。

## 仓库结构

```
docs/                 设计文档（事实源）
spike/                一次性可行性验证（hook + /goal 是否可观察/可中断）
bridge/               Hook Bridge：Claude Code hooks → server（含 settings 片段）
packages/
  shared/   @specgraph/shared   共享类型 + 运行时工具（数据契约单一事实源）
  server/   @specgraph/server   Node+TS 后端：GraphEngine / Adapter / Gate / Fastify(REST+SSE)
  web/      @specgraph/web      React + Vite + React Flow 前端
```

## 开发

```bash
npm install            # 安装 workspace 依赖
npm test               # 跑全部单测（Vitest，当前 86 个）
npm run build          # 构建 shared 类型
```

## 运行

```bash
# 1) 启动后端（默认端口 4737）
#    设 ANTHROPIC_API_KEY 启用真实内联判官；不设则用放行桩。
#    可选 SPECGRAPH_JUDGE_MODEL 换判官模型（默认 claude-opus-4-8）。
npm run start -w @specgraph/server

# 2) 启动前端（http://localhost:5173，已代理 /api 到后端）
npm run dev -w @specgraph/web

# 3) 接入一次真实执行（可中断场景，需在真实 Claude Code 会话里验证）
#    把 bridge/settings-hooks.json 的 hooks 段合并进 .claude/settings.json，
#    重启会话后跑一个 /goal 任务，前端选择对应 Run 即可看到实时图。
```

## 现状（MVP）

- ✅ 数据契约、后端（图引擎 / 适配器 / 三类 Gate / 经验写回 / REST+SSE）、内联 LLM 判官、SQLite 持久化、前端骨架；端到端冒烟通过，**86 单测绿**。
- ✅ 核心一致性层：`JudgeProvider` 抽象（订阅优先）+ 确定性审查编排（无持全图 LLM 主）+ 三类 scoped 审查子（单节点/关联/父目标）+ 经验两段式 + 节点 `provenance`（前端按来源着色）。审查编排接入 store/HITL 通路 + CLI/subagent provider live 验证为后续项。
- ✅ 内联一致性判官 `AnthropicJudge`（默认 `claude-opus-4-8`，结构化 JSON + fail-open）。设 `ANTHROPIC_API_KEY` 启用，否则放行桩。可用 `SPECGRAPH_JUDGE_MODEL` 换模型。
- ✅ 持久化 `node:sqlite`（零依赖）：事件为事实源，重启重放重建图。`SPECGRAPH_DB` 指定库文件（默认 `specgraph.db`）。
- ⏳ Hook Bridge + `/goal` 适配器已写，**需在真实 Claude Code 环境 live 验证**（见 `spike/README.md`、架构文档 §11）。

详见 [`docs/SpecGraph_Gate_MVP_Execution_Plan_v0.1.md`](./docs/SpecGraph_Gate_MVP_Execution_Plan_v0.1.md) §8 进度。
