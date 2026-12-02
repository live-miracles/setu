-- A member can post at most 10 comments a minute and 100 a day.
--
-- Every comment queues emails to the request's parties and the admin CC list, and
-- the shared Gmail sender and its queue serve the whole organisation. Nothing
-- limited how fast one member could comment, through the app's API or straight
-- through the Data API (the insert policy lets a member post to a request they can
-- see), so one script could back up everyone's notifications and drain the sender's
-- daily quota. The limit lives in a trigger so it covers both routes.
--
-- Comments are counted in their own log, not in `comments`: deleting a draft
-- request deletes its comments, and a count taken from them would start again.
-- Status and edit events (written by SQL functions) and a comment re-inserted by a
-- restore from the trash are not counted.
create table if not exists public.comment_rate_log (
  id bigint generated always as identity primary key,
  author_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists comment_rate_log_author_created_idx
  on public.comment_rate_log (author_id, created_at desc);

alter table public.comment_rate_log enable row level security;
revoke all on public.comment_rate_log from public, anon, authenticated;
grant select, insert, delete on public.comment_rate_log to service_role;

create or replace function public.limit_comment_rate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind <> 'comment'
     or new.author_id is null
     or coalesce(current_setting('setu.restoring', true), '') = 'on' then
    return new;
  end if;
  -- One author's comments are counted one at a time, so two at once cannot both
  -- slip under the limit.
  perform pg_advisory_xact_lock(hashtextextended('comment rate ' || new.author_id::text, 0));
  delete from public.comment_rate_log
   where author_id = new.author_id and created_at < now() - interval '1 day';
  if (select count(*) from public.comment_rate_log
       where author_id = new.author_id and created_at >= now() - interval '1 minute') >= 10
     or (select count(*) from public.comment_rate_log
          where author_id = new.author_id) >= 100 then
    raise exception 'You are commenting too fast. Please wait a little and try again.';
  end if;
  insert into public.comment_rate_log (author_id) values (new.author_id);
  return new;
end;
$$;

revoke all on function public.limit_comment_rate() from public, anon, authenticated;

drop trigger if exists comments_limit_rate on public.comments;
create trigger comments_limit_rate
  before insert on public.comments
  for each row execute procedure public.limit_comment_rate();
