-- 金价看板（2026-11-30，先上 Exp）：Supabase 准点触发 .github/workflows/gold.yml。时间为 UTC（北京时间 = UTC+8）。
--   北京时间周二至周六 07:50 主取、09:10 备援（COMEX 收盘后；备援在当天已生成时跳过 Wind 取数）
select cron.schedule('shortemotion-gold-primary', '50 23 * * 1-5', $$select private.shortemotion_dispatch('gold-primary')$$);
select cron.schedule('shortemotion-gold-backup', '10 1 * * 2-6', $$select private.shortemotion_dispatch('gold-backup')$$);
