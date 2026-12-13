-- How long the server keeps things, enforced every night at 21:40 UTC (03:10 in India). The privacy policy
-- (server/public/privacy.html) promises these periods, so change both together.
--   daily totals for the Monday email   60 days      (the app only sends the last 60 anyway)
--   moderation strike counts            30 days
--   AI budget counters (no personal data, per provider)   62 days
--   AI "resting" notes                  7 days after they end
--   food-learning links (person → food) go with their food (cascade); foods nobody logs for a year go on Sundays
-- Saved chats stay until the person deletes them (one chat, all chats, or the account); at most 200 chats are kept.
-- Prompt passes and daily prompt counts are already cleaned by "fitpilot-ai-cleanup".
select cron.unschedule('calros-data-retention') where exists (select 1 from cron.job where jobname = 'calros-data-retention');
select cron.schedule('calros-data-retention', '40 21 * * *', $job$
  delete from public.daily_stats where day < current_date - 60;
  delete from public.chat_strikes where day < current_date - 30;
  delete from public.ai_usage where updated < now() - interval '62 days';
  delete from public.ai_rest where until < now() - interval '7 days';
$job$);
