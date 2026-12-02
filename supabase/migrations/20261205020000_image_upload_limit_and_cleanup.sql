-- Uploaded photos: a cap on how many a member can start, and a way to find the
-- ones nothing uses any more.
--
-- Any non-viewer could mint signed upload URLs without limit, and an uploaded
-- object was never removed, not when a photo was replaced and not when a form was
-- never saved, so the shared storage quota could be filled. Uploads still go only
-- through the api Edge Function, which calls reserve_image_upload before it signs a
-- URL, and asks list_orphan_images for objects to remove (through the Storage API,
-- since deleting storage.objects rows would leave the files behind).

-- 1. A member can start at most 30 uploads an hour and 200 a day. Every upload is
--    a request to a shared Supabase project, and a photo is up to 50 KB.
create table if not exists public.image_upload_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists image_upload_log_user_created_idx
  on public.image_upload_log (user_id, created_at desc);

alter table public.image_upload_log enable row level security;
revoke all on public.image_upload_log from public, anon, authenticated;
grant select, insert, delete on public.image_upload_log to service_role;

create or replace function public.reserve_image_upload(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One member's uploads are counted one at a time, so two at once cannot both
  -- slip under the limit.
  perform pg_advisory_xact_lock(hashtextextended('image upload ' || p_user_id::text, 0));
  delete from public.image_upload_log
   where user_id = p_user_id and created_at < now() - interval '1 day';
  if (select count(*) from public.image_upload_log
       where user_id = p_user_id and created_at >= now() - interval '1 hour') >= 30
     or (select count(*) from public.image_upload_log where user_id = p_user_id) >= 200 then
    raise exception 'You have uploaded too many photos. Please wait a while and try again.';
  end if;
  insert into public.image_upload_log (user_id) values (p_user_id);
end;
$$;

revoke all on function public.reserve_image_upload(uuid) from public, anon, authenticated;
grant execute on function public.reserve_image_upload(uuid) to service_role;

-- 2. Objects in the photo bucket that no record points to. A photo is in use while
--    an inventory type or an inventory request holds its path, or while the trash
--    holds a deleted one that a restore would bring back. A new upload is left alone
--    for p_older_than, because its path is saved on the record only when the form is.
create or replace function public.list_orphan_images(
  p_limit integer default 20,
  p_older_than interval default interval '3 days'
)
returns setof text
language sql
security definer
set search_path = ''
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'request-images'
     and o.created_at < now() - p_older_than
     and not exists (select 1 from public.inventory_types t where t.image_path = o.name)
     and not exists (select 1 from public.inventory_requests r where r.image_path = o.name)
     and not exists (
       select 1
         from public.trash x
        where x.snapshot->'type'->>'image_path' = o.name
           or x.snapshot->'request'->>'image_path' = o.name
     )
   order by o.created_at
   limit greatest(1, least(p_limit, 100));
$$;

revoke all on function public.list_orphan_images(integer, interval) from public, anon, authenticated;
grant execute on function public.list_orphan_images(integer, interval) to service_role;
