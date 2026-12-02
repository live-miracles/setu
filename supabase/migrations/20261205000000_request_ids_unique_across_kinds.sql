-- A request id is unique across both kinds of request. Creating a request takes
-- the client's id (it doubles as the create's idempotency key, see
-- save_*_request_tx), and each table's primary key only kept it unique within
-- that table. A signed-in user could therefore create an inventory request
-- under the id of someone else's program request (approved programs' ids are on
-- the shared calendar). A comment names only its request's id, so the API filed
-- that program's comments under the impostor's request and emailed them to its
-- requester. Each request table now refuses an id the other table already holds,
-- whichever way the row arrives (a save, a restore from the trash).
--
-- Both triggers take the same transaction lock on the id before they look, so
-- two concurrent inserts of one id into the two tables cannot both pass.
create or replace function public.refuse_request_id_of_other_kind()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('request id ' || new.id::text, 0));
  if (tg_table_name = 'inventory_requests'
        and exists (select 1 from public.program_requests where id = new.id))
     or (tg_table_name = 'program_requests'
        and exists (select 1 from public.inventory_requests where id = new.id)) then
    raise exception 'This request id is already in use.';
  end if;
  return new;
end;
$$;

revoke all on function public.refuse_request_id_of_other_kind() from public, anon, authenticated;

drop trigger if exists inventory_requests_unique_id_across_kinds on public.inventory_requests;
create trigger inventory_requests_unique_id_across_kinds
  before insert on public.inventory_requests
  for each row execute procedure public.refuse_request_id_of_other_kind();

drop trigger if exists program_requests_unique_id_across_kinds on public.program_requests;
create trigger program_requests_unique_id_across_kinds
  before insert on public.program_requests
  for each row execute procedure public.refuse_request_id_of_other_kind();
