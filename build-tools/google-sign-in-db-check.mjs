// Isolated PostgreSQL check of the Before User Created hook: it refuses any sign-in provider but
// Google and still applies the email-domain allowlist. It applies the real migrations on top of a
// minimal stand-in for what they build on, uses fictional addresses and never connects to a hosted
// Supabase project.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();

const migration = (file) =>
    readFile(new URL(`../supabase/migrations/${file}`, import.meta.url), 'utf8');
const hook = async (user) =>
    (await db.query('select public.restrict_user_by_email_domain($1::jsonb) as result', [{ user }]))
        .rows[0].result;

try {
    await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create role supabase_auth_admin;
        create domain public.citext as text;
        create function public.set_updated_at() returns trigger language plpgsql
          as $$ begin return new; end $$;
        create function public.is_approver() returns boolean language sql
          as $$ select false $$;
    `);
    await db.exec(await migration('20260910000000_allowed_email_domains.sql'));
    await db.exec(await migration('20261204000000_google_sign_in_only.sql'));

    const ann = { email: 'ann@org.example', app_metadata: { provider: 'google' } };

    // Google sign-ups are let in, as before.
    assert.deepEqual(await hook(ann), {});

    // Any other provider is refused, whatever the address.
    for (const provider of ['email', 'phone', 'github', 'anonymous']) {
        const result = await hook({ ...ann, app_metadata: { provider } });
        assert.equal(result.error?.message, 'Sign in with Google.', provider);
        assert.equal(result.error?.http_code, 403, provider);
    }

    // A sign-up that names no provider is not refused for that reason.
    assert.deepEqual(await hook({ email: 'ann@org.example' }), {});
    assert.deepEqual(await hook({ email: 'ann@org.example', app_metadata: {} }), {});

    // The domain allowlist still applies to Google sign-ups.
    await db.exec(`insert into public.allowed_email_domains (domain) values ('org.example')`);
    assert.deepEqual(await hook(ann), {});
    const outsider = await hook({
        email: 'eve@elsewhere.example',
        app_metadata: { provider: 'google' },
    });
    assert.equal(outsider.error?.message, 'Access is restricted to approved email domains.');

    // Replacing the function kept it out of reach of the API roles.
    for (const role of ['anon', 'authenticated']) {
        const { rows } = await db.query(
            `select has_function_privilege($1, 'public.restrict_user_by_email_domain(jsonb)', 'execute') as ok`,
            [role],
        );
        assert.equal(rows[0].ok, false, role);
    }

    console.log('Google sign-in hook check passed.');
} finally {
    await db.close();
}
