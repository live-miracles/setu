-- A member who is not an Admin can delete at most 30 requests a day. The body is
-- that of 20261203000000_trash_bin.sql plus the check at the top;
-- CREATE OR REPLACE keeps the existing grants.

create or replace function public.trash_request(p_kind text, p_request_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  req jsonb;
  requester_name text;
  snap jsonb;
begin
  -- Moving a request to the trash is how a member deletes it, and the Trash page
  -- lists only the 500 newest entries, so one member could bury everyone else's
  -- deletions under their own. Anyone who is not an Admin can delete at most 30
  -- requests a day; the trash itself is the count.
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin')
     and (select count(*) from public.trash
           where deleted_by = p_actor
             and kind in ('inventory_request', 'program_request')
             and deleted_at >= now() - interval '1 day') >= 30 then
    raise exception 'You have deleted too many requests today. Ask an Admin, or try again tomorrow.';
  end if;
  if p_kind = 'inventory' then
    select to_jsonb(r) into req from public.inventory_requests r where r.id = p_request_id for update;
    if req is null then raise exception 'Request not found.'; end if;
    snap := jsonb_build_object(
      'request', req,
      'participants', coalesce((select jsonb_agg(to_jsonb(p))
        from public.inventory_request_participants p where p.request_id = p_request_id), '[]'),
      'items', coalesce((select jsonb_agg(to_jsonb(i))
        from public.inventory_request_items i where i.request_id = p_request_id), '[]'),
      'itemLabels', coalesce((select jsonb_agg(to_jsonb(l))
        from public.inventory_request_item_labels l
        join public.inventory_request_items i on i.id = l.request_item_id
       where i.request_id = p_request_id), '[]'),
      'comments', coalesce((select jsonb_agg(to_jsonb(c))
        from public.comments c where c.inventory_request_id = p_request_id), '[]')
    );
  elsif p_kind = 'program' then
    select to_jsonb(r) into req from public.program_requests r where r.id = p_request_id for update;
    if req is null then raise exception 'Request not found.'; end if;
    snap := jsonb_build_object(
      'request', req,
      'participants', coalesce((select jsonb_agg(to_jsonb(p))
        from public.program_request_participants p where p.request_id = p_request_id), '[]'),
      'sessions', coalesce((select jsonb_agg(to_jsonb(s))
        from public.program_sessions s where s.request_id = p_request_id), '[]'),
      'comments', coalesce((select jsonb_agg(to_jsonb(c))
        from public.comments c where c.program_request_id = p_request_id), '[]')
    );
  else
    raise exception 'Unknown request kind.';
  end if;

  select name into requester_name from public.profiles where id = (req->>'requester_id')::uuid;
  insert into public.trash (kind, record_id, name, detail, snapshot, deleted_by)
  values (p_kind || '_request', p_request_id, coalesce(req->>'name', ''),
          coalesce(requester_name, ''), snap, p_actor);

  if p_kind = 'inventory' then
    delete from public.inventory_requests where id = p_request_id;
  else
    delete from public.program_requests where id = p_request_id;
  end if;
end;
$$;
