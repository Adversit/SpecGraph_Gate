# SpecGraph Gate — 可行性 Spike

一次性验证代码，**不是产品代码**，验证完即可丢。目标：证实架构文档 §11 的几个地基假设是否在你的真实环境里成立。

## 验证目标（对应架构文档 §11）

1. **能否实时抓到事件** —— Claude Code hooks 是否把执行事件喂给我们。
2. **`/goal` 的子智能体是否可见** —— PreToolUse(Agent) 能否拿到子任务 prompt，PostToolUse(Agent) 能否拿到结果。
3. **HITL 反馈通路是否成立** —— 我们 deny 一个 Agent 调用后，主智能体是否收到理由并作出反应。
4. **子智能体内部是否可见** —— 子智能体上下文里的工具/文件事件是否也经 hook 上报（payload 带 `agent_id`）。
5. **延迟是否可接受** —— 每个 PreToolUse(Agent) 多一次本地往返的代价。

## 前置

- Node 18+（用到内置 `fetch`、`http`，零依赖）。
- 一个能跑 `/goal`（或任意会调用 **Agent 工具**派生子智能体）的 Claude Code 会话。

## 步骤

1. **启动 spike server**（单独终端，保持开着）：
   ```bash
   node spike/server.mjs
   ```
   浏览器打开 **http://127.0.0.1:4737** —— 这是实时事件查看器。

2. **挂上 hooks**：把 `spike/settings-hooks.json` 里的 `hooks` 段合并进 `.claude/settings.json`（项目级）或 `~/.claude/settings.json`。
   - 若 `${CLAUDE_PROJECT_DIR}` 不展开，改成 `hook.mjs` 的绝对路径。
   - 改完**重启 Claude Code 会话**让 hooks 生效。

3. **跑一个真实任务**：在该会话里发起一个会拆成 2–3 个子智能体的 `/goal` 任务（或任何会用 Agent 工具的任务）。
   - 观察网页：应实时出现 `SessionStart → PreToolUse(Agent) → SubagentStart → … → PostToolUse(Agent) → … → Stop`。
   - `PreToolUse(Agent)` 行应显示 **task=子智能体的 prompt**；`PostToolUse(Agent)` 应显示 **result=子智能体的结果**。

4. **测 HITL 反馈通路**：让某个子智能体的 task 文本里包含标记 **`SPIKE_DENY`**（例如在 `/goal` 里要求"派一个子任务，其描述包含 SPIKE_DENY"）。
   - server 会对该 PreToolUse(Agent) 返回 **deny + 理由**。
   - **关键观察**：主智能体是否收到那段理由（"请说明你收到了本反馈…"）并据此改变行为。收到 = HITL 通路成立。

5. **看原始事件**：`spike/hook-raw.log` 记录了每个 hook 的**完整 stdin**。用它核对 `/goal` 到底吐了哪些字段（架构 §6.1 映射表以此为准）。

## 结题判定

| 目标 | 通过标准 |
|---|---|
| 实时抓事件 | 网页随任务推进实时刷新出事件 |
| `/goal` 子智能体可见 | PreToolUse(Agent).task 有子任务 prompt；PostToolUse(Agent).tool_output 有结果 |
| HITL 反馈 | 主智能体明确收到 deny 理由并作出反应 |
| 子智能体内部可见 | hook-raw.log 中出现带 `agent_id` 的 PreToolUse/PostToolUse（子智能体内部工具调用） |
| 延迟 | 单次 PreToolUse(Agent) 阻塞耗时在可接受范围 |

- **全过** → 地基成立。回填架构文档（把"Task 工具"统一改为"Agent 工具"、确认 §11 各项），然后写 MVP 执行计划。
- **HITL 不过**（deny 不能阻塞或理由不回传）→ 走架构 §6.2 的退化路径：不阻塞，仅把差异写入下一轮提示/通知（软反馈）。
- **子智能体内部不可见** → 证据采集只能依赖 PostToolUse(Agent) 的最终结果 + 文件系统快照对比，需在架构里相应调整证据模型。

## 清理

删掉 `spike/` 目录，并从 settings.json 移除 `hooks` 段即可。

## 安全说明

- hook 脚本对任何错误一律 **fail-open（放行）**，server 不开也不会弄崩你的会话。
- 只有当子任务 task 文本含 `SPIKE_DENY` 时才会 deny，不会误伤正常任务。可用 `SPIKE_DENY_TOKEN` 环境变量改标记。
- server 只监听 `127.0.0.1`，本机回环。
