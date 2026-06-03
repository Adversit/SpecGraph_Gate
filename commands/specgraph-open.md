---
name: specgraph-open
description: 启动 SpecGraph Gate 并在浏览器打开执行可视化 + 一致性审查界面
allowed-tools: Bash
---

启动 SpecGraph Gate（若未运行）并打开它的可视化界面，然后把地址告诉用户。

执行以下命令（CLI 零依赖，会在需要时自动构建前端并起 server）：

```bash
node "${CLAUDE_PLUGIN_ROOT}/cli/specgraph.mjs" start
node "${CLAUDE_PLUGIN_ROOT}/cli/specgraph.mjs" open
```

就绪后界面在 http://localhost:4737 （UI 与 API 同源）。在界面里：
- 左侧「历史 · 并行 Run」选择本会话对应的 Run（runId = session_id）查看实时执行图；
- 顶栏「运行中一致性检查」开关控制是否边跑边查（默认关 = 纯观察）；
- 顶栏「运行一致性审查」对当前图做事后多范围（单节点/关联/父目标）审查。
