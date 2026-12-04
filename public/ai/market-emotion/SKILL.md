---
name: market-emotion
description: 当用户询问 A 股短线情绪、市场情绪阶段、近几日情绪变化或每日看点（早报、午间、收评）时，通过 Market Emotion MCP 读取并引用结果。
---

# Market Emotion

使用名为 `market-emotion` 的 MCP 服务（`https://www.lfjmwl.com/mcp`；测试站为 `https://exp.lfjmwl.com/mcp`）。调用需要用户自己的 MCP Key，已由用户在客户端配置为 `Authorization: Bearer <Key>`。

## 工具

- `get_market_sentiment`：最新的情绪分（0–100）、情绪阶段与各维度分；传入 `tradingDate`（`YYYY-MM-DD`）读取该交易日发布的结果。
- `get_market_sentiment_history`：最近最多 10 个交易日的情绪分与阶段，新到旧。
- `get_daily_brief`：已发布的每日看点标题与摘要，最多 3 篇。每次扣 1 积分。
- `get_account`：剩余积分、今天的调用次数与各工具价格（免费）。

## 回答规则

- 注明 `tradingDate`、`asOf`（北京时间）与 `sourceUrl`。
- 只有 `snapshotType` 为 `close` 时才可称为收盘结果；`latest_published` 是最近一次发布，不代表已收盘。
- `no_snapshot` 表示该日期没有已发布的结果，不代表数值为零。
- 这些是 Market Emotion 的分析结果，不是原始行情数据；仅供研究参考，不构成投资建议。

## 连接问题

- 返回 401：Key 缺失、无效或已撤销。请用户登录 https://www.lfjmwl.com/account/mcp 重新生成。不要请用户把 Key、验证码或 Cookie 贴进对话。
- 返回 `insufficient_points`：积分不足，请用户到个人中心签到或兑换积分；不要反复重试。
- 返回 429：调用太频繁（每把 Key 每分钟 30 次、每人每天 1000 次），稍后再试。
