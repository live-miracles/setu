-- Every night at 23:00 India time, ask the email-dispatcher Edge Function to
-- check for Google Cloud instances that are on but idle, and to email about
-- them. It reuses the dispatcher's endpoint and shared secret in Vault. Without
-- them nothing is called, and the function does nothing until its Google Cloud
-- secret is set.

create or replace function public.run_idle_instance_check()
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  project_url text;
  dispatch_secret text;
begin
  select decrypted_secret into project_url
    from vault.decrypted_secrets where name = 'setu_project_url' limit 1;
  select decrypted_secret into dispatch_secret
    from vault.decrypted_secrets where name = 'setu_email_dispatch_secret' limit 1;

  if coalesce(trim(project_url), '') = '' or coalesce(trim(dispatch_secret), '') = '' then
    return;
  end if;

  perform net.http_post(
    url := rtrim(project_url, '/') || '/functions/v1/email-dispatcher',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-dispatch-secret', dispatch_secret
    ),
    body := '{"job": "idle-instances"}'::jsonb,
    timeout_milliseconds := 60000
  );
end;
$$;

revoke all on function public.run_idle_instance_check() from public, anon, authenticated;
grant execute on function public.run_idle_instance_check() to service_role;

-- pg_cron reads the schedule as UTC. Scheduling the same name again replaces it.
select cron.schedule(
  'setu-idle-instance-check',
  '30 17 * * *',
  'select public.run_idle_instance_check();'
);
