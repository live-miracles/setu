-- Archiving. An inventory type, inventory label, user, department, program
-- type, program language or session type that is no longer in use is archived
-- instead of deleted: it leaves the pickers (and an archived user can no longer
-- sign in or use the API) but stays on every request, comment, user and roster
-- shift that mentions it, and can be unarchived at any time. Deleting is kept
-- for records nothing uses yet; those go to the trash
-- (20261203000000_trash_bin.sql), except the three named options, which are
-- one word each.

alter table public.inventory_types add column archived_at timestamptz;
alter table public.inventory_type_labels add column archived_at timestamptz;
alter table public.profiles add column archived_at timestamptz;
alter table public.departments add column archived_at timestamptz;
alter table public.program_types add column archived_at timestamptz;
alter table public.program_languages add column archived_at timestamptz;
alter table public.session_types add column archived_at timestamptz;

-- Deleting a department used to clear it from every user and request that had
-- it (on delete set null). A department in use can no longer be deleted.
alter table public.profiles
  drop constraint profiles_department_id_fkey,
  add constraint profiles_department_id_fkey
    foreign key (department_id) references public.departments(id) on delete restrict;
alter table public.inventory_requests
  drop constraint inventory_requests_department_id_fkey,
  add constraint inventory_requests_department_id_fkey
    foreign key (department_id) references public.departments(id) on delete restrict;
alter table public.program_requests
  drop constraint program_requests_department_id_fkey,
  add constraint program_requests_department_id_fkey
    foreign key (department_id) references public.departments(id) on delete restrict;

-- Users cannot archive or unarchive themselves through the Data API.
create or replace function public.protect_profile_security_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user = 'authenticated' and (
    new.role is distinct from old.role
    or new.email is distinct from old.email
    or new.sign_in_blocked is distinct from old.sign_in_blocked
    or new.archived_at is distinct from old.archived_at
  ) then
    raise exception 'Role and email can only be changed by an administrator.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
