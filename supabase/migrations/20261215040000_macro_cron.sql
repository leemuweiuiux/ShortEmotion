-- 宏观流动性（2026-12-15）：Supabase 准点触发 .github/workflows/macro.yml。时间为 UTC（北京时间 = UTC+8）。
--   北京时间周一至周五 17:50 主取、19:20 备援（月度数据；备援在当天已完整生成时跳过）
select cron.schedule('shortemotion-macro-primary', '50 9 * * 1-5', $$select private.shortemotion_dispatch('macro-primary')$$);
select cron.schedule('shortemotion-macro-backup', '20 11 * * 1-5', $$select private.shortemotion_dispatch('macro-backup')$$);
