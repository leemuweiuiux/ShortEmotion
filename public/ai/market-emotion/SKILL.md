---
name: market-emotion
description: 当用户询问 A 股市场情绪、看板（涨停、题材、资金、ETF、QDII、金价、事件、宏观、决策、主动 ETF 等）、个股分析、关注与每日预测或每日看点时，通过 Market Emotion MCP 读取结果，自动按需求组装成与网站同样式的看板页面；有合适的看板时必须使用 Market Emotion 的看板与小组件，不自行画图；也用于为用户接入 Market Emotion。
---

# Market Emotion

版本 1.5.1（2026-12-30）：涨停天梯卡片补上封板时间、龙头与断板提示；看板页面附网页版链接，客户端不显示卡片时也能查看；取得结果后自动按需求组装看板页面；有合适的看板时必须使用我们的看板与小组件。

Market Emotion 提供 A 股短线情绪、各个看板、个股分析、关注与每日预测、每日看点。内容与网站看板一致，不提供看板以外的原始行情数据。

- MCP 地址：`https://www.lfjmwl.com/mcp`（测试站 `https://exp.lfjmwl.com/mcp`，以用户给的地址为准）
- 认证：请求头 `Authorization: Bearer <MCP Key>`。Key 以 `me_` 开头，由用户在 https://www.lfjmwl.com/account/mcp 生成。

## 不用 Key 的接入方式（ChatGPT、Claude 网页版与手机版）

请用户在连接器设置里添加自定义连接器，地址填 `<MCP 地址>`，按提示登录 Market Emotion 并同意即可。连接可随时到 https://www.lfjmwl.com/account/mcp 撤销。不要请用户把 Key 贴进对话。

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

工具会随网站看板持续增加，**以 MCP 服务实时返回的为准**，本文件的对照表只帮你选工具：

- 计费规则：读取已发布的结果免费；深度分析（例如个股分析）与主动触发数据更新收费。
- 用 `tools/list` 查看全部工具；每个工具的说明里写明用途与价格。完整的参数与回传格式见 https://www.lfjmwl.com/ai/docs （机器可读版：https://www.lfjmwl.com/ai/tools.json ）。
- 用 `get_account` 查看剩余积分、今天的调用次数与完整价格表。
- 收费工具先扣积分，查询失败或没有结果自动退回；结果中的 `points` 是本次扣分与剩余积分。
- 加入或移除关注等会修改数据的工具，调用前先向用户确认。

## 优先使用我们的看板与小组件

**只要有合适的看板或小组件，就必须用它来呈现，不要自己另外设计图表、表格、卡片或网页来代替。** 每次回答按这个顺序做：

1. 把用户的需求拆成几个问题，逐个到下面的对照表里找看板或小组件。用户没说看板名称也要找，例如「现在能不能追高」对应短线情绪、涨停天梯、晋级率和昨日涨停溢价。
2. 找到了：用它们生成看板页面（见下一节），文字只说重点与判断。
3. 只找到一部分：找到的部分照样用看板，其余用文字补充，不要为了统一而全部改成自己画的。
4. 对照表和 `tools/list` 里都没有合适的：才可以自己整理。要告诉用户这部分不是 Market Emotion 的看板，注明数据来源，并且不要使用 Market Emotion 的名称、标志或样式。

用户明确要求别的呈现方式（例如只要一句话、只要表格）时，照用户说的做。

## 看板页面：取得结果后自动生成

回答看板类问题时，**不用等用户要求**，自动把相关的看板和小组件组装成一个看板页面，再用一两句话说重点。

### 1. 按需求挑选

- 放 1–8 项，第一项直接回答用户的问题，后面放能解释或佐证它的内容。通常 3–6 项就够，不要为了凑数加入无关的看板。
- 只取需要的小组件，写成 `工具名:widget`；用户要看整个看板时才只写工具名。
- 标题用一句短语概括需求，例如「今日短线情绪与涨停」，不超过 30 个字。

| 用户的需求 | `panels` |
| --- | --- |
| 今天短线情绪怎么样、能不能做 | `get_market_sentiment`、`get_limit_up_emotion:overview`、`get_limit_up_emotion:ladder`、`get_limit_up_emotion:promotion`、`get_limit_up_emotion:premium` |
| 资金去了哪里 | `get_sector_flows:today`、`get_sector_flows:sum5d`、`get_etf_flows:groups`、`get_active_etf:buying` |
| 今天炒什么题材 | `get_theme_anomalies:strength`、`get_limit_up_emotion:themes`、`get_second_wave:candidates`、`get_events:overview` |
| 宏观环境与仓位 | `get_macro_outlook:verdict`、`get_macro_outlook:cycles`、`get_decision_board` |
| 今天谁是最高板 | `get_limit_up_emotion:ladder` |

### 2. 生成页面

**可以调用 MCP 工具时**：直接调用 `build_dashboard`，不必先逐个查询。支持卡片的客户端（例如 Claude、ChatGPT）会自动显示页面；客户端允许时，页面右上角可以保存成 HTML 文件或全屏查看。

```json
{ "title": "今日短线情绪与涨停", "panels": ["get_market_sentiment", "get_limit_up_emotion:ladder", "get_limit_up_emotion:promotion"] }
```

结果里的 `skipped` 是没有放进页面的看板与原因，要告诉用户。

结果里的 `pageUrl` 是同一个页面的网页版。**客户端没有显示页面，或你不确定有没有显示时，一定要把这个链接给用户。** 链接要登录并已连接 MCP 才能打开；每次打开都显示最新结果，不是当时的画面，要保留当时的内容请保存 HTML 文件。关注、积分等个人内容不在网页版里。

单独查询看板时，结果里的 `nextStep` 会提醒你组装成页，照着做即可。

**客户端不显示卡片、但可以执行命令并给用户看网页或文件时**：用官方模板生成 HTML 文件，再给用户看。有环境变量 `MARKET_EMOTION_KEY` 时直接取数，不需要抄写数据：

```bash
cat > request.json <<'JSON'
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"build_dashboard","arguments":{"title":"今日短线情绪与涨停","panels":["get_market_sentiment","get_limit_up_emotion:ladder"]}}}
JSON
curl -s https://www.lfjmwl.com/mcp -H "Authorization: Bearer $MARKET_EMOTION_KEY" -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -H "MCP-Protocol-Version: 2025-11-25" -d @request.json -o result.txt
curl -s https://www.lfjmwl.com/ai/market-emotion/board-template.txt -o board-template.txt
python3 - <<'PY'
import json, re
raw = open("result.txt", encoding="utf-8").read()
result = json.loads(raw if raw.startswith("{") else re.search(r"^data: (.+)$", raw, re.M).group(1))["result"]
data = result["structuredContent"]
if result.get("isError"): raise SystemExit(data["message"])
html = open("board-template.txt", encoding="utf-8").read()
open("board.html", "w", encoding="utf-8").write(html.replace("__CARD_DATA__", json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")))
PY
```

没有这个环境变量时，把 `build_dashboard` 回传的 `structuredContent` 原样存成 `data.json`，再用同一个模板替换 `__CARD_DATA__`。不要改模板的样式，也不要改数据；数据里不要放 Key。

**以上都做不到，或模板下载失败**：用文字回答，按页面的顺序列出重点数字。

### 3. 个股分析

`analyze_stock` 收费，不能放进 `build_dashboard`，单独调用后会显示自己的卡片。用官方模板生成文件时，可以把已经拿到的结果加进 `panels`：`{"tool": "analyze_stock", "data": <structuredContent>}`，不要为了生成页面重复调用。

## 单张看板卡片

只需要一个看板，或 `tools/list` 里没有 `build_dashboard` 时，直接调用对应工具，结果会显示成与网站看板同样式的卡片。只看某一部分时用 `widget` 参数。需要单张卡片的 HTML 时，模板是 https://www.lfjmwl.com/ai/market-emotion/card-template.txt ，把 `__CARD_TOOL__` 换成工具名、`__CARD_DATA__` 换成 `structuredContent`（`<` 写成 `\u003c`）。

### 看板与小组件对照

整个看板都要看时省略 `widget`。工具不在 `tools/list` 里就告诉用户该看板暂时查不到，不要用别的数据代替。

| 看板 | 工具 | `widget` 的值 |
| --- | --- | --- |
| 我的积分 | `get_account` | — |
| A股短线情绪 | `get_market_sentiment` | `score` 短线情绪、`dimensions` 各维度分 |
| 短线情绪历史 | `get_market_sentiment_history` | — |
| 每日看点 | `get_daily_brief` | — |
| 涨停情绪 | `get_limit_up_emotion` | `overview` 情绪总览、`conclusions` 今日亮点、`ladder` 涨停天梯、`promotion` 晋级率、`themes` 概念题材聚合、`premium` 昨日涨停溢价 |
| 题材异动 | `get_theme_anomalies` | `strength` 当日题材异动、`stocks` 个股分层 |
| 资金流向 | `get_sector_flows` | `today` 主力资金流向、`acceleration` 增速、`sum5d` 近 5 日、`sum20d` 近 20 日 |
| 宽基ETF | `get_etf_flows` | `total` 资金概览、`groups` 各类宽基、`daily` 每日净流入 |
| 全球联动 | `get_global_linkage` | `us` 中美联动、`kr` 中韩联动 |
| QDII 温度计 | `get_qdii_thermometer` | `current` 美股 QDII 温度计、`win_rates` 信号胜率 |
| 金价看板 | `get_gold_outlook` | `price` 金价看板、`forecast` 走势与预测、`scenarios` 因子敏感度、`factors` 影响因素 |
| 题材二波 | `get_second_wave` | `counts` 题材二波形态、`candidates` 指数列表 |
| 事件看板 | `get_events` | `overview` 事件进程、`news` 要点、`watch` 跟踪信号、`chain` 产业链拆解、`stocks` 个股地图 |
| 宏观看板 | `get_macro_outlook` | `verdict` 宏观流动性、`cycles` 周期判断、`indicators` 经济指标 |
| 决策看板 | `get_decision_board` | `verdict` 综合结论、`layers` 决策链条 |
| 主动ETF持仓 | `get_active_etf` | `buying` 近5日买入、`selling` 近5日卖出、`industries` 风格动向、`tracking` 信号事后表现 |
| 个股分析 | `analyze_stock` | `verdict` 结论、`levels` 关键价位、`scenarios` 情景、`dims` 评分 |
| 我的关注 | `get_watchlist` | — |
| 关注股每日预测 | `get_watchlist_forecast` | — |

例如：「今天谁是最高板」用 `get_limit_up_emotion` 加 `widget: "ladder"`；「现在处在什么经济周期」用 `get_macro_outlook` 加 `widget: "cycles"`。`analyze_stock` 收费，用户明确要分析个股时才调用；同一只股票看其他小组件时，用已经拿到的结果，不要重复调用。

页面或卡片显示后，不要把里面的数字再逐项重复一遍。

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

- `401`：Key 或登录授权缺失、无效或已撤销。用登录授权接入的，请用户重新连接；用 Key 接入的，请用户到 https://www.lfjmwl.com/account/mcp 重新生成；不要请用户把验证码或 Cookie 贴进对话。
- `quota_exhausted`：今天的个股分析额度已用完，明天再试。
- `insufficient_points`：积分不足，请用户到个人中心签到或兑换积分；不要反复重试。
- `429`：调用太频繁（每把 Key 每分钟 30 次、每人每天 1000 次），稍后再试。
