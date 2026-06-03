# SpecGraph Gate —— 插件测试指南

目标：用插件形态接入一次真实 `/goal`，在浏览器看执行图 + 一致性审查。

---

## 0. 一次性准备（在本仓库 `SpecGraph_Gate_PRD/` 里做一次）

```bash
npm install
npm run build -w @specgraph/shared
npm run build -w @specgraph/web      # 让 server 能同源托管 UI（也可让 CLI 自动构建）
npm test                              # 确认 94 单测全绿（可选）
```

> server 默认用 **claude -p 订阅**判官（审查时才调用），无需 API key。

---

## 1. 启用插件（二选一）

**A. 快速试（单次会话，最省事）** —— 启动 claude 时直接挂载插件目录：

```bash
claude --plugin-dir "G:/AI_projects/SpecGraph_Gate_PRD"
```

**B. 持久安装（跨会话生效）** —— 在 Claude Code 里：

```text
/plugin marketplace add G:/AI_projects/SpecGraph_Gate_PRD
/plugin install specgraph-gate@specgraph-local
```

启用后这些 hooks 自动生效（无需改任何项目的 `.claude/settings.json`）：
`PreToolUse(Agent)` / `PostToolUse(Agent)` / `Stop` → 观察建图；`SessionStart` → 按需启动。

> 不想用插件？也可以 CLI 模式：在被观察的项目里跑
> `node "G:/AI_projects/SpecGraph_Gate_PRD/cli/specgraph.mjs" init`
> 把 hooks 写进该项目的 `.claude/settings.json`。

---

## 2. 启动可视化服务

- **自动**：启用插件时设环境变量 `SPECGRAPH_AUTOSTART=1`，`SessionStart` 会后台起 server 并把地址注入会话。
- **手动**（推荐第一次用）：
  ```bash
  node "G:/AI_projects/SpecGraph_Gate_PRD/cli/specgraph.mjs" start
  ```
  就绪后打开 **http://localhost:4737** （UI 与 API 同源，一个进程）。

> 先验证链路：UI 左下点 **「注入演示 Run」** → 看到登录任务图 + 能点「运行一致性审查」，说明 server/UI 正常，再去跑真实 `/goal`。

---

## 3. 新开文件夹 + 新开 session，跑测试 `/goal`

在一个**新的空文件夹**里 `cd` 进去、**新开一个 Claude Code 会话**（插件已启用），粘贴下面这条 `/goal`：

```text
/goal 用 Python 实现一个轻量命令行视频剪辑工具 TUI Video Cutter。请把任务拆给多个子智能体并行推进：
①扫描素材目录（如 /home/exam/assets/videos、./videos）列出可用视频文件；
②做一个交互式 TUI 菜单，让用户选择视频、设置起止时间或持续时长；
③封装本地 ffmpeg 完成裁剪并输出到指定目录、打印输出文件路径；
④对非法输入做校验（路径不存在 / 时间格式错误 / 起始时间大于结束时间 / 输出失败）；
⑤写 README-USE.md + 测试脚本 + 示例输入输出。
约束：优先轻量依赖、不依赖外部网络、代码可直接运行。
最后请确认各子模块的接口契约一致：用户在 TUI 选定的「文件路径 / 起止时间 / 输出目录」要能一致地传递到 ffmpeg 封装和输出环节，避免字段名或时间单位（秒 vs 时:分:秒）不匹配。
```

为什么用这条：它会 **fan-out 成多个子任务**（扫描 / TUI / 裁剪 / 校验 / 文档测试），正好触发护城河——
- **关联审查**：前后子模块的「文件路径/时间/输出目录」接口对不对得上；
- **父目标审查**：这些子任务合起来撑不撑得起「能跑的剪辑工具」。

---

## 4. 在浏览器看什么

打开 http://localhost:4737：

1. **左侧「历史 · 并行 Run」**：会冒出本会话的 Run（`runId = session_id`），实时显示节点数 / 已验证 / 已审查。点它聚焦。
2. **中间画布**：子任务节点随执行实时长出；按状态着色（运行中蓝色呼吸 / 完成黄 / 已验证绿 / 返工红），SpecGraph 派生节点用虚线。
3. **顶栏「运行中检查」开关**：打开后，执行中每次子任务派发都会被判官实时一致性检查（claude -p），不一致会反馈主智能体（帮长任务跑得更稳）。默认关 = 纯观察、零 LLM 成本。
4. **顶栏「运行一致性审查」**：对当前整张图做事后多范围审查（单节点 / 关联 / 父目标），结论标注到节点。
5. **点节点**：右侧看 来源 Prompt / 结果 / 审查结论（findings + 建议）/ 经验摘要。
6. 顶栏 **☀/☾/A** 切换 亮 / 暗 / 跟随系统主题。

---

## 5. 已知前提（若图里只有根节点）

`/goal` 必须通过 **`Agent` 工具**派发子任务，hook 才能捕获。如果跑完图里只有 1 个根节点，说明该 `/goal` 实现没走 `Agent` 工具——把现象告诉我，我帮你看 hook 日志 / 调匹配器（这正是 M4 要现场确认的一项）。
