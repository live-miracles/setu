-- The app signs people in with Google only, and Google's own consent screen is what keeps outsiders
-- out. Any other sign-in method left switched on in Supabase (email and password, say, with
-- "Confirm email" off) would let someone create an account under an address they do not own, and
-- the profile created for it would take that address as its email, which request parties are
-- matched on. The Before User Created hook, which already applies the domain allowlist, now also
-- refuses to create an account for any provider other than Google.
--
-- Members an Admin adds, and users restored from the trash, are created through the admin API,
-- which does not run this hook, so they are unaffected. A missing provider is not refused: Supabase
-- always sets it, and the person signing up cannot leave it out.
create or replace function public.restrict_user_by_email_domain(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  candidate_email text := event->'user'->>'email';
  provider text := event->'user'->'app_metadata'->>'provider';
begin
  if provider is not null and provider <> 'google' then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 403,
        'message', 'Sign in with Google.'
      )
    );
  end if;
  if public.is_email_domain_allowed(candidate_email) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object(
    'error', jsonb_build_object(
      'http_code', 403,
      'message', 'Access is restricted to approved email domains.'
    )
  );
end;
$$;
