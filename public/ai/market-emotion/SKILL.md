---
name: market-emotion
description: 当用户询问 A 股市场情绪、看板（涨停、题材、资金、ETF、QDII、金价、事件等）、个股分析、关注与每日预测或每日看点时，通过 Market Emotion MCP 读取并引用结果；也用于为用户接入 Market Emotion。
---

# Market Emotion

Market Emotion 提供 A 股短线情绪、各个看板、个股分析、关注与每日预测、每日看点。内容与网站看板一致，不提供看板以外的原始行情数据。

- MCP 地址：`https://www.lfjmwl.com/mcp`（测试站 `https://exp.lfjmwl.com/mcp`，以用户给的地址为准）
- 认证：请求头 `Authorization: Bearer <MCP Key>`。Key 以 `me_` 开头，由用户在 https://www.lfjmwl.com/account/mcp 生成。

## 接入步骤（用户把 Key 交给你时）

Key 只保存在 MCP 设置或环境变量里：不要写进本文件或其他文档，不要提交到代码仓库，回复中不要显示完整 Key。

按你所在的环境选一种：

1. **Claude Code**：执行
   `claude mcp add --transport http market-emotion <MCP 地址> --header "Authorization: Bearer <Key>"`
2. **Codex**：在 `~/.codex/config.toml` 加入
   ```toml
   [mcp_servers.market-emotion]
   url = "<MCP 地址>"
   http_headers = { Authorization = "Bearer <Key>" }
   ```
3. **其他支持远程 MCP 的客户端**：加入
   ```json
   { "mcpServers": { "market-emotion": { "type": "http", "url": "<MCP 地址>", "headers": { "Authorization": "Bearer <Key>" } } } }
   ```
4. **无法添加 MCP、但可以执行命令**：把 Key 存成环境变量 `MARKET_EMOTION_KEY`，直接用 HTTP 调用（见下方「直接调用」）。

设置后调用 `get_account` 确认连上，告诉用户剩余积分。部分客户端需要重新启动才会加载新的 MCP。

## 工具与价格

工具会随网站看板持续增加，**以 MCP 服务实时返回的为准**，不要依赖本文件或记忆里的清单：

- 计费规则：读取已发布的结果免费；深度分析（例如个股分析）与主动触发数据更新收费。
- 用 `tools/list` 查看全部工具；每个工具的说明里写明用途与价格。完整的参数与回传格式见 https://www.lfjmwl.com/ai/docs （机器可读版：https://www.lfjmwl.com/ai/tools.json ）。
- 用 `get_account` 查看剩余积分、今天的调用次数与完整价格表。
- 收费工具先扣积分，查询失败或没有结果自动退回；结果中的 `points` 是本次扣分与剩余积分。
- 加入或移除关注等会修改数据的工具，调用前先向用户确认。

## 保持最新

本文件可能被复制到本机后不再更新。遇到以下情况，重新读取 https://www.lfjmwl.com/ai/market-emotion/SKILL.md 并按最新版本操作：

- 用户提到你找不到的功能或工具；
- 工具调用返回你不认识的错误代码；
- 距上次读取已超过 30 天。

网站上线新功能后，用户不需要重新生成 Key；新的工具在开新对话或重启客户端后出现。

## 回答规则

- 注明 `tradingDate`、`asOf`（北京时间）与 `sourceUrl`。
- 只有 `snapshotType` 为 `close` 时才可称为收盘结果；`latest_published` 是最近一次发布，不代表已收盘。
- `no_snapshot` 表示该日期没有已发布的结果，不代表数值为零。
- 这些是 Market Emotion 的分析结果，仅供研究参考，不构成投资建议。

## 直接调用（无法添加 MCP 时）

每次请求独立，不需要先 `initialize`：

```bash
curl -s https://www.lfjmwl.com/mcp \
  -H "Authorization: Bearer $MARKET_EMOTION_KEY" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -H "MCP-Protocol-Version: 2025-11-25" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_market_sentiment","arguments":{}}}'
```

返回可能是 JSON，也可能是以 `data: ` 开头的一行事件流，取其中的 `result.structuredContent`。用 `"method":"tools/list"` 可查看全部工具。

## 出错时

- `401`：Key 缺失、无效或已撤销。请用户到 https://www.lfjmwl.com/account/mcp 重新生成；不要请用户把验证码或 Cookie 贴进对话。
- `quota_exhausted`：今天的个股分析额度已用完，明天再试。
- `insufficient_points`：积分不足，请用户到个人中心签到或兑换积分；不要反复重试。
- `429`：调用太频繁（每把 Key 每分钟 30 次、每人每天 1000 次），稍后再试。
