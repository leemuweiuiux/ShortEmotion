-- 事件看板（2026-12-01 上主站）：Supabase 准点触发 .github/workflows/events.yml。时间为 UTC（北京时间 = UTC+8）。
--   北京时间周一至周五 16:20 主取、18:20 备援（收盘后；备援在当天已生成时跳过 Wind 取数）
select cron.schedule('shortemotion-events-primary', '20 8 * * 1-5', $$select private.shortemotion_dispatch('events-primary')$$);
select cron.schedule('shortemotion-events-backup', '20 10 * * 1-5', $$select private.shortemotion_dispatch('events-backup')$$);
