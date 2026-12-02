-- Replacing a request's participants checks, under the request's row lock, that
-- the caller is still allowed to. The API checks that the caller is a party first,
-- but then makes more database calls before it saves, and a participant removed in
-- that gap could put themselves back. The rule is the one the workflow actions
-- use (an approver, the requester, the lead, or a participant, never a viewer).
-- The body is otherwise that of 20261128000000_activity_events.sql;
-- CREATE OR REPLACE keeps the existing grants.

create or replace function public.save_request_participants_tx(
  p_kind text,
  p_request_id uuid,
  p_participants jsonb,
  p_actor_id uuid default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  request_status text;
  requester uuid;
  lead text;
  actor_role public.user_role;
  actor_email text;
  is_party boolean;
  old_participants jsonb;
  change jsonb;
begin
  if p_actor_id is not null then
    select role, email::text into actor_role, actor_email
      from public.profiles where id = p_actor_id;
  end if;

  if p_kind = 'inventory' then
    select status::text, requester_id, lead_email::text into request_status, requester, lead
      from public.inventory_requests where id = p_request_id for update;
    if not found then raise exception 'Request not found.'; end if;
    -- Checked again now that the request is locked: the caller was a party when the
    -- API looked, but may have been removed since, and must not put themselves back.
    if p_actor_id is not null then
      select exists (
        select 1 from public.inventory_request_participants rp
         where rp.request_id = p_request_id
           and (rp.profile_id = p_actor_id
                or lower(rp.external_email::text) = lower(actor_email))
      ) into is_party;
    end if;
    if p_actor_id is not null
       and not (
         coalesce(actor_role::text, 'viewer') in ('admin', 'approver')
         or (coalesce(actor_role::text, 'viewer') <> 'viewer'
             and (requester = p_actor_id
                  or is_party
                  or lower(lead) = lower(actor_email)))
       ) then
      raise exception 'You are not allowed to edit participants on this request.';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object(
      'profile_id', rp.profile_id, 'external_email', rp.external_email
    )), '[]'::jsonb) into old_participants
      from public.inventory_request_participants rp where rp.request_id = p_request_id;
    delete from public.inventory_request_participants where request_id = p_request_id;
    insert into public.inventory_request_participants (request_id, profile_id, external_email)
    select p_request_id, (participant->>'profile_id')::uuid, participant->>'external_email'
      from jsonb_array_elements(p_participants) as participant;
  elsif p_kind = 'program' then
    select status::text, requester_id, lead_email::text into request_status, requester, lead
      from public.program_requests where id = p_request_id for update;
    if not found then raise exception 'Request not found.'; end if;
    -- Checked again now that the request is locked (see above).
    if p_actor_id is not null then
      select exists (
        select 1 from public.program_request_participants rp
         where rp.request_id = p_request_id
           and (rp.profile_id = p_actor_id
                or lower(rp.external_email::text) = lower(actor_email))
      ) into is_party;
    end if;
    if p_actor_id is not null
       and not (
         coalesce(actor_role::text, 'viewer') in ('admin', 'approver')
         or (coalesce(actor_role::text, 'viewer') <> 'viewer'
             and (requester = p_actor_id
                  or is_party
                  or lower(lead) = lower(actor_email)))
       ) then
      raise exception 'You are not allowed to edit participants on this request.';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object(
      'profile_id', rp.profile_id, 'external_email', rp.external_email
    )), '[]'::jsonb) into old_participants
      from public.program_request_participants rp where rp.request_id = p_request_id;
    delete from public.program_request_participants where request_id = p_request_id;
    insert into public.program_request_participants (request_id, profile_id, external_email)
    select p_request_id, (participant->>'profile_id')::uuid, participant->>'external_email'
      from jsonb_array_elements(p_participants) as participant;
  else
    raise exception 'Unknown request kind.';
  end if;

  if request_status <> 'draft' then
    change := public.activity_set_change(
      'Participants',
      public.activity_participants_json(old_participants),
      public.activity_participants_json(p_participants)
    );
    if change is not null then
      perform public.record_request_edit(p_kind, p_request_id, p_actor_id, jsonb_build_array(change));
    end if;
  end if;
end;
$$;
