-- Trash bin. Deleting an inventory type, an inventory label, a user, a
-- department or a request no longer loses it: the row and the rows that belong to it are
-- copied into public.trash as one JSON snapshot, then deleted. Every screen, list, email and SQL function keeps reading the live
-- tables, so nothing has to learn to skip "deleted" rows. An administrator
-- can restore an entry for 30 days; after that purge_trash() removes it.
--
-- Snapshots hold whole rows (to_jsonb), so a restore puts back the same ids,
-- display ids (printed QR codes keep working), timestamps and activity.
--
-- What each snapshot holds:
--   inventory_request  request, participants, items, item labels, activity
--   program_request    request, participants, sessions, activity
--   inventory_type     type and its labels
--   inventory_label    the label
--   department         the department
-- Types, labels, users and departments that are already used cannot be
-- deleted: they are
-- archived instead (20261203010000_archive.sql), which keeps them on every
-- request that mentions them.
--   user               profile and request participations. The auth identity
--                      is deleted by the edge function and recreated with the
--                      same id on restore (restore_user_from_trash).

create table public.trash (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in (
    'inventory_request', 'program_request', 'inventory_type', 'inventory_label', 'user',
    'department'
  )),
  record_id uuid not null,
  name text not null default '',
  detail text not null default '',
  snapshot jsonb not null,
  deleted_by uuid references public.profiles(id) on delete set null,
  deleted_at timestamptz not null default now()
);

create index trash_deleted_at_idx on public.trash (deleted_at desc);

-- Only the edge function (service role) reads or writes the trash.
alter table public.trash enable row level security;
revoke all on public.trash from public, anon, authenticated;
grant select, insert, delete on public.trash to service_role;

-- Restoring re-inserts activity rows; they were emailed when first written.
drop trigger if exists comments_enqueue_email on public.comments;
create trigger comments_enqueue_email
  after insert on public.comments
  for each row
  when (coalesce(current_setting('setu.restoring', true), '') <> 'on')
  execute procedure public.enqueue_comment_emails();

-- Superseded by trash_inventory_type (which, unlike it, refuses a type that
-- requests use).
drop function if exists public.delete_inventory_type_with_items(uuid);

-- --- moving to the trash ---------------------------------------------------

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

create or replace function public.trash_inventory_type(p_type_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  item_type jsonb;
begin
  select to_jsonb(t) into item_type from public.inventory_types t where t.id = p_type_id for update;
  if item_type is null then raise exception 'Inventory type not found.'; end if;
  if exists (select 1 from public.inventory_request_items where inventory_type_id = p_type_id) then
    raise exception 'This inventory type is used by inventory requests and cannot be deleted. Archive it instead.';
  end if;
  insert into public.trash (kind, record_id, name, detail, snapshot, deleted_by)
  values ('inventory_type', p_type_id,
          concat_ws(' · ', nullif(item_type->>'brand', ''), nullif(item_type->>'name', ''),
                    nullif(item_type->>'model', '')),
          '',
          jsonb_build_object(
            'type', item_type,
            'labels', coalesce((select jsonb_agg(to_jsonb(l))
              from public.inventory_type_labels l where l.inventory_type_id = p_type_id), '[]')
          ),
          p_actor);
  -- Its labels cascade.
  delete from public.inventory_types where id = p_type_id;
end;
$$;

create or replace function public.trash_inventory_label(p_label_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  label jsonb;
  type_name text;
begin
  select to_jsonb(l) into label from public.inventory_type_labels l where l.id = p_label_id for update;
  if label is null then raise exception 'Inventory label not found.'; end if;
  if exists (select 1 from public.inventory_request_item_labels where inventory_type_label_id = p_label_id) then
    raise exception 'This label is used by an inventory request and cannot be deleted. Archive it instead.';
  end if;
  select concat_ws(' · ', nullif(brand, ''), nullif(name, ''), nullif(model, ''))
    into type_name
    from public.inventory_types where id = (label->>'inventory_type_id')::uuid;
  insert into public.trash (kind, record_id, name, detail, snapshot, deleted_by)
  values ('inventory_label', p_label_id,
          coalesce(nullif(label->>'name', ''), '#' || (label->>'display_id')),
          coalesce(type_name, ''), jsonb_build_object('label', label), p_actor);
  delete from public.inventory_type_labels where id = p_label_id;
end;
$$;

-- Departments used by a user or a request are archived instead (and the
-- foreign keys refuse it too, 20261203010000_archive.sql).
create or replace function public.trash_department(p_department_id uuid, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  department jsonb;
begin
  select to_jsonb(d) into department from public.departments d where d.id = p_department_id for update;
  if department is null then raise exception 'Department not found.'; end if;
  if exists (select 1 from public.profiles where department_id = p_department_id)
     or exists (select 1 from public.inventory_requests where department_id = p_department_id)
     or exists (select 1 from public.program_requests where department_id = p_department_id) then
    raise exception 'This department has users or requests and cannot be deleted. Archive it instead.';
  end if;
  insert into public.trash (kind, record_id, name, detail, snapshot, deleted_by)
  values ('department', p_department_id, coalesce(department->>'name', ''),
          coalesce(department->>'short_name', ''), jsonb_build_object('department', department),
          p_actor);
  delete from public.departments where id = p_department_id;
end;
$$;

-- Snapshots a user before the edge function deletes their auth identity (which
-- cascades to the profile). Returns the trash entry, which the caller removes
-- again if that deletion fails.
create or replace function public.trash_user(p_profile_id uuid, p_actor uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  profile jsonb;
  entry_id uuid;
begin
  select to_jsonb(p) into profile from public.profiles p where p.id = p_profile_id;
  if profile is null then raise exception 'User not found.'; end if;
  insert into public.trash (kind, record_id, name, detail, snapshot, deleted_by)
  values ('user', p_profile_id, coalesce(profile->>'name', ''), coalesce(profile->>'email', ''),
          jsonb_build_object(
            'profile', profile,
            'inventoryParticipants', coalesce((select jsonb_agg(to_jsonb(x))
              from public.inventory_request_participants x where x.profile_id = p_profile_id), '[]'),
            'programParticipants', coalesce((select jsonb_agg(to_jsonb(x))
              from public.program_request_participants x where x.profile_id = p_profile_id), '[]')
          ),
          p_actor)
  returning id into entry_id;
  return entry_id;
end;
$$;

-- --- restoring ---------------------------------------------------------------

-- Restores a request, inventory type or inventory label and removes its trash
-- entry. Returns {kind, recordId}. Users go through restore_user_from_trash.
create or replace function public.restore_from_trash(p_trash_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  entry public.trash%rowtype;
  snap jsonb;
  request_place uuid;
begin
  select * into entry from public.trash where id = p_trash_id for update;
  if not found then raise exception 'This item is no longer in the trash.'; end if;
  snap := entry.snapshot;
  perform set_config('setu.restoring', 'on', true);

  begin
    if entry.kind = 'inventory_request' then
      if exists (
        select 1 from jsonb_populate_recordset(null::public.inventory_request_items, snap->'items') i
         where not exists (select 1 from public.inventory_types t where t.id = i.inventory_type_id)
      ) then
        raise exception 'An inventory type this request uses is not in the catalogue. Restore it from the trash first.';
      end if;
      insert into public.inventory_requests overriding system value
        select * from jsonb_populate_record(null::public.inventory_requests, snap->'request');
      insert into public.inventory_request_participants
        select * from jsonb_populate_recordset(null::public.inventory_request_participants, snap->'participants') p
         where p.profile_id is null or exists (select 1 from public.profiles where id = p.profile_id);
      insert into public.inventory_request_items
        select * from jsonb_populate_recordset(null::public.inventory_request_items, snap->'items');
      -- A label deleted since then is left off; the line and its quantity stay.
      insert into public.inventory_request_item_labels
        select * from jsonb_populate_recordset(null::public.inventory_request_item_labels, snap->'itemLabels') l
         where exists (select 1 from public.inventory_type_labels where id = l.inventory_type_label_id);
      insert into public.comments
        select * from jsonb_populate_recordset(null::public.comments, snap->'comments');

    elsif entry.kind = 'program_request' then
      insert into public.program_requests overriding system value
        select * from jsonb_populate_record(null::public.program_requests, snap->'request');
      insert into public.program_request_participants
        select * from jsonb_populate_recordset(null::public.program_request_participants, snap->'participants') p
         where p.profile_id is null or exists (select 1 from public.profiles where id = p.profile_id);
      insert into public.program_sessions
        select * from jsonb_populate_recordset(null::public.program_sessions, snap->'sessions');
      insert into public.comments
        select * from jsonb_populate_recordset(null::public.comments, snap->'comments');

      -- An approved program holds its place: refuse if another program was
      -- approved there in the meantime (same rule as approving).
      if snap->'request'->>'status' = 'approved' then
        request_place := (snap->'request'->>'place_id')::uuid;
        perform 1 from public.places where id = request_place for update;
        if exists (
          select 1
            from public.program_sessions current_session
            join public.program_requests other_request
              on other_request.place_id = request_place
             and other_request.status = 'approved'
             and other_request.id <> entry.record_id
            join public.program_sessions other_session on other_session.request_id = other_request.id
           where current_session.request_id = entry.record_id
             and current_session.start_at < other_session.end_at + interval '1 hour'
             and other_session.start_at < current_session.end_at + interval '1 hour'
        ) then
          raise exception 'This approved program cannot be restored: another program is now scheduled at its place within an hour of its sessions.';
        end if;
      end if;

    elsif entry.kind = 'inventory_type' then
      insert into public.inventory_types overriding system value
        select * from jsonb_populate_record(null::public.inventory_types, snap->'type');
      insert into public.inventory_type_labels overriding system value
        select * from jsonb_populate_recordset(null::public.inventory_type_labels, snap->'labels');

    elsif entry.kind = 'department' then
      insert into public.departments
        select * from jsonb_populate_record(null::public.departments, snap->'department');

    elsif entry.kind = 'inventory_label' then
      if not exists (
        select 1 from public.inventory_types where id = (snap->'label'->>'inventory_type_id')::uuid
      ) then
        raise exception 'This label''s inventory type is not in the catalogue. Restore the type from the trash first.';
      end if;
      insert into public.inventory_type_labels overriding system value
        select * from jsonb_populate_record(null::public.inventory_type_labels, snap->'label');

    else
      raise exception 'Users are restored through restore_user_from_trash.';
    end if;
  exception
    when unique_violation then
      raise exception 'Something with the same name already exists. Rename or delete it, then restore again.';
    when foreign_key_violation then
      raise exception 'Something this item points to (a person, place or option) no longer exists. Restore or recreate it first.';
  end;

  delete from public.trash where id = p_trash_id;
  return jsonb_build_object('kind', entry.kind, 'recordId', entry.record_id);
end;
$$;

-- Second half of restoring a user. The edge function has recreated the auth
-- identity with the same id, so handle_new_user made a fresh profile; this puts
-- the saved profile and request participations back and removes the entry.
create or replace function public.restore_user_from_trash(p_trash_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  entry public.trash%rowtype;
begin
  select * into entry from public.trash where id = p_trash_id and kind = 'user' for update;
  if not found then raise exception 'This user is no longer in the trash.'; end if;
  if not exists (select 1 from auth.users where id = entry.record_id) then
    raise exception 'The sign-in identity for this user has not been recreated.';
  end if;

  delete from public.profiles where id = entry.record_id;
  insert into public.profiles
    select * from jsonb_populate_record(null::public.profiles, entry.snapshot->'profile');
  insert into public.inventory_request_participants
    select * from jsonb_populate_recordset(null::public.inventory_request_participants,
                                           entry.snapshot->'inventoryParticipants') p
     where exists (select 1 from public.inventory_requests where id = p.request_id)
  on conflict do nothing;
  insert into public.program_request_participants
    select * from jsonb_populate_recordset(null::public.program_request_participants,
                                           entry.snapshot->'programParticipants') p
     where exists (select 1 from public.program_requests where id = p.request_id)
  on conflict do nothing;

  delete from public.trash where id = p_trash_id;
end;
$$;

-- --- emptying ----------------------------------------------------------------

create or replace function public.purge_trash()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.trash where deleted_at < now() - interval '30 days';
$$;

revoke all on function public.trash_request(text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.trash_inventory_type(uuid, uuid) from public, anon, authenticated;
revoke all on function public.trash_inventory_label(uuid, uuid) from public, anon, authenticated;
revoke all on function public.trash_user(uuid, uuid) from public, anon, authenticated;
revoke all on function public.trash_department(uuid, uuid) from public, anon, authenticated;
revoke all on function public.restore_from_trash(uuid) from public, anon, authenticated;
revoke all on function public.restore_user_from_trash(uuid) from public, anon, authenticated;
revoke all on function public.purge_trash() from public, anon, authenticated;
grant execute on function public.trash_request(text, uuid, uuid) to service_role;
grant execute on function public.trash_inventory_type(uuid, uuid) to service_role;
grant execute on function public.trash_inventory_label(uuid, uuid) to service_role;
grant execute on function public.trash_user(uuid, uuid) to service_role;
grant execute on function public.trash_department(uuid, uuid) to service_role;
grant execute on function public.restore_from_trash(uuid) to service_role;
grant execute on function public.restore_user_from_trash(uuid) to service_role;

do $$
declare
  existing_job bigint;
begin
  select jobid into existing_job from cron.job where jobname = 'setu-purge-trash';
  if existing_job is not null then perform cron.unschedule(existing_job); end if;
  perform cron.schedule('setu-purge-trash', '30 3 * * *', 'select public.purge_trash();');
end;
$$;
