-- An archived user has no rights in the database.
--
-- Archiving a member bans their sign-in and makes the API refuse them, but a
-- session they already held stayed valid for up to an hour, and Row Level
-- Security did not look at archived_at: current_role(), and so is_admin(),
-- is_approver() and every rule built on them, still gave an archived Admin their
-- role, so for that hour they could, straight through the Data API, add an address
-- to the email CC list (a lasting channel, since the dispatcher copies every later
-- email to it), widen or empty the sign-in domain allowlist, or post comments that
-- are emailed to a request's parties. They could also still read the requests they
-- own or take part in.
--
-- current_role() now returns nothing for an archived profile, which turns every
-- policy and helper that depends on a role off at once, and the two request
-- visibility rules and the own-profile edit rule check archived_at themselves.
-- Catalogue reads that need only a signed-in user are unchanged.
create or replace function public.current_role()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and archived_at is null
$$;

create or replace function public.can_view_inventory_request(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role() is not null and (
    public.current_role() <> 'user'
    or exists (select 1 from public.inventory_requests r where r.id = target and r.requester_id = auth.uid())
    or exists (
      select 1 from public.inventory_request_participants p
      where p.request_id = target and p.profile_id = auth.uid()
    )
    or exists (
      select 1
        from public.inventory_requests r
        join public.profiles me on me.id = auth.uid()
       where r.id = target
         and (
           lower(r.lead_email::text) = lower(me.email::text)
           or exists (
             select 1 from public.inventory_request_participants p
              where p.request_id = r.id
                and lower(p.external_email::text) = lower(me.email::text)
           )
         )
    )
  )
$$;

create or replace function public.can_view_program_request(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_role() is not null and (
    public.current_role() <> 'user'
    or exists (select 1 from public.program_requests r where r.id = target and r.requester_id = auth.uid())
    or exists (
      select 1 from public.program_request_participants p
      where p.request_id = target and p.profile_id = auth.uid()
    )
    or exists (
      select 1
        from public.program_requests r
        join public.profiles me on me.id = auth.uid()
       where r.id = target
         and (
           lower(r.lead_email::text) = lower(me.email::text)
           or exists (
             select 1 from public.program_request_participants p
              where p.request_id = r.id
                and lower(p.external_email::text) = lower(me.email::text)
           )
         )
    )
  )
$$;

drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles for update to authenticated
  using (id = auth.uid() and archived_at is null)
  with check (id = auth.uid() and archived_at is null);
