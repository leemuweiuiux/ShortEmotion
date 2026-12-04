---
name: market-emotion
description: 当用户询问个股分析、关注列表与每日预测，或 A 股短线情绪、涨停情绪、题材异动、板块资金、宽基 ETF、全球联动、QDII 温度、金价预测、题材二波、事件驱动或每日看点时，通过 Market Emotion MCP 读取并引用结果；也用于为用户接入 Market Emotion。
---

# Market Emotion

Market Emotion 提供 A 股短线情绪分（0–100）、情绪阶段与每日看点等自己的分析结果，不提供原始行情数据。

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

- `get_market_sentiment`：最新的情绪分、情绪阶段与各维度分；传入 `tradingDate`（`YYYY-MM-DD`）读取该交易日的结果。免费。
- `get_market_sentiment_history`：最近最多 10 个交易日的情绪分与阶段，新到旧。免费。
- `get_daily_brief`：已发布的每日看点标题与摘要，最多 3 篇。每次 1 积分。
- `get_account`：剩余积分、今天的调用次数与各工具价格。免费。

看板工具（内容与网站看板一致，每次 1 积分）：

- `get_limit_up_emotion`：涨停情绪——涨跌停家数、最高连板、晋级率、昨日涨停溢价、题材强弱、看板结论与连板天梯。
- `get_theme_anomalies`：题材异动——正在被攻击的题材、强度与状态，个股分层（点火、核心、跟风、候选）。
- `get_sector_flows`：资金流向——板块主力净流入今日前十、流出前五、增速榜、近 5 日与 20 日累计。
- `get_etf_flows`：宽基 ETF 资金——按指数分组的最新一日、近 5 日、近 20 日净流入。
- `get_global_linkage`：全球联动——中美、中韩题材与个股配对及其涨跌。
- `get_qdii_thermometer`：QDII 温度计——纳指、标普 QDII 的当前温度等级与各等级历史胜率。
- `get_gold_outlook`：金价看板——4 周与 1 周预测、上涨概率、合理价偏离、因子影响、内外盘价差。
- `get_second_wave`：题材二波——已启动与待确认的概念指数。
- `get_events`：事件看板——已登记事件的阶段、指数表现、估值、观察指标与相关个股。

个股工具：

- `resolve_stock`：名称或代码转标准代码（例如 贵州茅台 → 600519.SH）。免费。
- `analyze_stock`：任意一只 A 股的个股分析（趋势结构、胜率与赔率、关键价位、短线与波段判断、历史同类结构、事件驱动）。今天已有有效报告时沿用，扣 2 积分；否则重新分析，扣 10 积分并占用每人每天 10 次的额度（与网站共用），约需 20–40 秒。
- `get_watchlist`：关注列表与最近收盘价、涨跌幅。免费。
- `add_to_watchlist` / `remove_from_watchlist`：加入（最多 10 只）或移除关注。免费。移除前先向用户确认。
- `get_watchlist_forecast`：关注股的每日看涨、看跌预测与命中结果（含是否跑赢大盘）。每次 1 积分。

收费工具先扣积分，查询失败或没有结果自动退回；结果中的 `points` 是本次扣分与剩余积分。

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
