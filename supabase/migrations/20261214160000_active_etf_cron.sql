-- 主动ETF持仓（2026-12-14）：Supabase 准点触发 .github/workflows/active-etf.yml。时间为 UTC（北京时间 = UTC+8）。
--   北京时间周一至周五 08:40 主取、09:10 备援（申赎清单开盘前公布；备援在当天清单已处理时跳过）
select cron.schedule('shortemotion-active-etf-primary', '40 0 * * 1-5', $$select private.shortemotion_dispatch('active-etf-primary')$$);
select cron.schedule('shortemotion-active-etf-backup', '10 1 * * 1-5', $$select private.shortemotion_dispatch('active-etf-backup')$$);
