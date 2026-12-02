-- A member never chooses a comment's id.
--
-- The api function already lets the database generate the id of a comment (the
-- client's id is only an idempotency key, 20261205000000), but the insert rule on
-- comments let a member who posts straight through the Data API name any id.
-- Trashing a request keeps its comments' ids in the snapshot, so a member who knew
-- one could post a comment under it elsewhere and make the restore fail on the
-- clash. An insert made as a signed-in member now always gets a fresh id; rows
-- written by the database's own functions and by a restore from the trash (which
-- must keep their ids) are not touched.
create or replace function public.generate_member_comment_id()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' then
    new.id := gen_random_uuid();
  end if;
  return new;
end;
$$;

revoke all on function public.generate_member_comment_id() from public, anon, authenticated;

drop trigger if exists comments_generate_member_id on public.comments;
create trigger comments_generate_member_id
  before insert on public.comments
  for each row execute procedure public.generate_member_comment_id();
