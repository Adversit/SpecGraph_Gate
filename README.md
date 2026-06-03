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
npm test               # 跑全部单测（Vitest，当前 94 个）
npm run build -w @specgraph/shared   # 构建 shared 类型
npm run build -w @specgraph/web      # 构建前端（server 同源托管）
```

## 运行（一个进程：UI + API 同源）

```bash
# 起 server —— 同时托管前端构建产物，打开 http://localhost:4737 即可
node cli/specgraph.mjs start          # 等价于 npm run start -w @specgraph/server（会自动构建前端）
# 判官默认走 claude -p（订阅，无需 API key）；SPECGRAPH_JUDGE_BACKEND=anthropic|none 可切。
# 运行中一致性检查默认关（纯观察）；前端开关或 SPECGRAPH_INLINE=1 开启。
```

## 作为 Claude Code 插件接入

启用 `specgraph-gate` 插件后，hooks 全局自动观察每个会话的 `Agent` 子任务派发（无需改项目 `.claude`）。
新开会话跑 `/goal` / Workflow → 浏览器看实时图 + 一致性审查。完整步骤（含 TUI Video Cutter 测试 `/goal`）见
[`docs/PLUGIN_TEST_GUIDE.md`](./docs/PLUGIN_TEST_GUIDE.md)。

```text
# 持久安装
/plugin marketplace add <本仓库路径>
/plugin install specgraph-gate@specgraph-local
# 或单次试用： claude --plugin-dir <本仓库路径>
```

## 现状（MVP）

- ✅ 数据契约、后端（图引擎 / 适配器 / 三类 Gate / 经验写回 / REST+SSE / 同源托管 UI）、SQLite 持久化、前端；端到端 smoke 通过，**94 单测绿**。
- ✅ 核心一致性层：`JudgeProvider`（**默认 claude -p 订阅**）+ 确定性审查编排（无持全图 LLM 主）+ 三类 scoped 审查子（单节点/关联/父目标）+ 经验两段式 + 节点 `provenance`，已接进 `store.review` / `POST /review` / `gate_completed` SSE。
- ✅ 运行中一致性检查可开关（默认关 = 纯观察、零 LLM；前端开关 / `SPECGRAPH_INLINE=1`）；`/health`、`/config` 端点。
- ✅ 插件化：Claude Code 插件（hooks 自动观察）+ `specgraph` CLI（start/open/health/init）+ 明/暗/自动主题前端。
- ✅ 持久化 `node:sqlite`（零依赖）：事件为事实源，重启重放重建图。`SPECGRAPH_DB` 指定库文件（默认 `specgraph.db`）。
- 🔶 hook 路径已 runtime 验证（真实 Agent payload 驱动建图）；**交互式 `/goal` live 待真实会话**（见 `docs/PLUGIN_TEST_GUIDE.md`）。

详见 [`docs/SpecGraph_Gate_MVP_Execution_Plan_v0.1.md`](./docs/SpecGraph_Gate_MVP_Execution_Plan_v0.1.md) §8 进度。
