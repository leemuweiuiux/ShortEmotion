-- A股投资决策（2026-12-17）：Supabase 准点触发 .github/workflows/decision.yml。时间为 UTC（北京时间 = UTC+8）。
--   北京时间周一至周五 15:40 主取、16:50 备援（备援在当天已完整生成时跳过 Wind 取数）；Exp 15:45 取一次（写 decision-exp-data）。
--   GitHub 自带定时只作 17:30 的最后后备。
select cron.schedule('shortemotion-decision-primary', '40 7 * * 1-5', $$select private.shortemotion_dispatch('decision-primary')$$);
select cron.schedule('shortemotion-decision-backup', '50 8 * * 1-5', $$select private.shortemotion_dispatch('decision-backup')$$);
select cron.schedule('shortemotion-decision-exp-primary', '45 7 * * 1-5', $$select private.shortemotion_dispatch('decision-exp-primary')$$);
