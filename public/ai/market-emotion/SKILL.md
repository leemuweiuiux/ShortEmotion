---
name: market-emotion
description: Retrieve and cite Market Emotion's published A-share market sentiment scores, recent history, market breadth, limit-up and limit-down activity, and daily editorial briefs when users ask about A股市场情绪、涨跌停、市场广度或每日复盘.
---

# Market Emotion

Use the `market-emotion` MCP server at `https://www.lfjmwl.com/mcp` if available. Use `https://exp.lfjmwl.com/mcp` when testing the exp site. Keep the configured endpoint and returned sources in the same environment. The public tools work without an account.

- `get_market_sentiment` for the latest published score and component scores, or pass `tradingDate` (`YYYY-MM-DD`) for a specific trading day's published snapshot.
- `get_market_sentiment_history` to compare up to 10 trading days. Results are newest first.
- `get_market_board_summary` with `market_breadth`, `limit_activity`, or `daily_brief` to retrieve the corresponding published summary. Use `tradingDate` for a specific day.

Use the returned `tradingDate`, `asOf` (Asia/Shanghai), and `sourceUrl` in the answer. Only call a historical snapshot closing data when `snapshotType` is `close`. For `latest_published`, use the displayed quote time without inferring that a close is available. Treat missing fields as unavailable. Treat the daily brief as editorial coverage. A `no_snapshot` error means that Market Emotion has no published result for the request, not that the market metric has a zero value.

## 校驗連線與權限

1. 核對遠端服務是 `https://www.lfjmwl.com/mcp`，使用 Streamable HTTP。用客戶端完成 `initialize`，再用 `tools/list` 查工具。公開版應列出上述三個查詢工具，每個都標示 `annotations.readOnlyHint: true`，並在 `_meta.securitySchemes` 宣告 `type: noauth`。
2. 在不帶認證資訊的情況下呼叫 `get_market_sentiment`，參數為 `{}`。收到含 `score`、`tradingDate` 和 `sourceUrl` 的 `structuredContent`，表示公開讀取成功。`no_snapshot` 代表該日期無可用快照，`data_unavailable` 代表來源暫時無法讀取。
3. 工具清單說明服務提供的能力。以伺服器的實際呼叫結果判定權限。遇到 `401` 或 `403`，先核對網址、客戶端的連線設定與工作區是否允許自訂 MCP。公開版不需要郵箱驗證碼、Cookie 或 API key。現時個股分析結果、關注列表編輯和個股預測仍在網站會員區。
4. 日後若工具明確宣告 OAuth，可讓客戶端開啟 Market Emotion 的官方授權頁，使用郵箱驗證碼登入並確認所需權限，再用有權的唯讀工具核對連線。切勿請使用者把驗證碼、Cookie 或 access token 貼進對話或 MCP JSON。提交或修改資料前，需取得對該筆操作的明確確認。

If the host cannot connect to MCP, read the [published sentiment pages](https://www.lfjmwl.com/market) or [daily briefs](https://www.lfjmwl.com/news) with the host's usual browsing tools and cite the exact page. [Connection settings and MCP JSON](https://www.lfjmwl.com/ai) are available for hosts that can add remote servers.
