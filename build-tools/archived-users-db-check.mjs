// Isolated PostgreSQL check of migration 20261205030000: an archived user has no
// role and cannot see requests or edit their profile through Row Level Security,
// while an active user is unaffected. Does not connect to hosted data.
// Runs as part of `npm test` (db-checks.test.mjs); to run it alone:
// node build-tools/archived-users-db-check.mjs /absolute/path/to/pglite/dist/index.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ADMIN, PLAIN, OTHER] = [uuid(1), uuid(2), uuid(3)];

try {
    await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create schema auth;
        create function auth.uid() returns uuid language sql stable
          as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
        create type public.user_role as enum ('viewer', 'user', 'approver', 'admin');
        create table public.profiles (
            id uuid primary key, email text not null, name text not null default '',
            role public.user_role not null default 'user', archived_at timestamptz
        );
        create table public.inventory_requests (
            id uuid primary key, requester_id uuid not null, lead_email text not null default ''
        );
        create table public.inventory_request_participants (
            id uuid primary key default gen_random_uuid(), request_id uuid not null,
            profile_id uuid, external_email text
        );
        create table public.program_requests (
            id uuid primary key, requester_id uuid not null, lead_email text not null default ''
        );
        create table public.program_request_participants (
            id uuid primary key default gen_random_uuid(), request_id uuid not null,
            profile_id uuid, external_email text
        );
        -- The helpers as the initial schema defined them, which ignore archived_at.
        create function public.current_role() returns public.user_role
          language sql stable security definer set search_path = public
          as $$ select role from public.profiles where id = auth.uid() $$;
        create function public.is_approver() returns boolean
          language sql stable security definer set search_path = public
          as $$ select public.current_role() in ('admin', 'approver') $$;
        create function public.is_admin() returns boolean
          language sql stable security definer set search_path = public
          as $$ select public.current_role() = 'admin' $$;
        create function public.can_view_inventory_request(target uuid) returns boolean
          language sql stable as $$ select true $$;
        create function public.can_view_program_request(target uuid) returns boolean
          language sql stable as $$ select true $$;
        alter table public.profiles enable row level security;
        create policy "read profiles" on public.profiles for select to authenticated using (true);
        create policy "users update own profile" on public.profiles for update to authenticated
            using (id = auth.uid()) with check (id = auth.uid());
        grant usage on schema public, auth to authenticated;
        grant select, update on public.profiles to authenticated;
        insert into profiles (id, email, role) values
            ('${ADMIN}', 'admin@example.test', 'admin'),
            ('${PLAIN}', 'plain@example.test', 'user'),
            ('${OTHER}', 'other@example.test', 'user');
        insert into inventory_requests values
            ('${uuid(100)}', '${PLAIN}', ''), ('${uuid(101)}', '${OTHER}', '');
        insert into program_requests values ('${uuid(200)}', '${OTHER}', 'plain@example.test');
    `);
    await db.exec(
        await readFile(
            new URL(
                '../supabase/migrations/20261205030000_archived_users_have_no_rights.sql',
                import.meta.url,
            ),
            'utf8',
        ),
    );
    const as = async (user, sql) => {
        await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false)`);
        return (await db.query(sql)).rows[0];
    };
    const view = (user) =>
        as(
            user,
            `select public.current_role() as role, public.is_admin() as admin,
                    public.is_approver() as approver,
                    public.can_view_inventory_request('${uuid(100)}') as own,
                    public.can_view_inventory_request('${uuid(101)}') as foreign,
                    public.can_view_program_request('${uuid(200)}') as lead`,
        );

    // Active users keep exactly what they had.
    assert.deepEqual(await view(ADMIN), {
        role: 'admin',
        admin: true,
        approver: true,
        own: true,
        foreign: true,
        lead: true,
    });
    const plain = await view(PLAIN);
    assert.equal(plain.role, 'user');
    assert.equal(plain.admin, false);
    assert.equal(plain.own, true);
    assert.equal(plain.foreign, false);
    assert.equal(plain.lead, true, 'a lead is matched on the profile email');

    // An archived admin has no role, and a request-by-request rule gives them nothing.
    await db.query(`update profiles set archived_at = now() where id = $1`, [ADMIN]);
    const archivedAdmin = await view(ADMIN);
    assert.equal(archivedAdmin.role, null);
    assert.notEqual(archivedAdmin.admin, true);
    assert.notEqual(archivedAdmin.approver, true);
    assert.equal(archivedAdmin.own, false);
    assert.equal(archivedAdmin.foreign, false);

    // An archived plain user cannot see even their own requests or the ones they lead.
    await db.query(`update profiles set archived_at = now() where id = $1`, [PLAIN]);
    const archivedPlain = await view(PLAIN);
    assert.equal(archivedPlain.role, null);
    assert.equal(archivedPlain.own, false);
    assert.equal(archivedPlain.lead, false);

    // An archived user cannot edit their own profile; an active one still can.
    const edit = async (user) => {
        await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false)`);
        await db.exec('set role authenticated');
        try {
            return (
                await db.query(`update profiles set name = 'x' where id = '${user}' returning id`)
            ).rows.length;
        } finally {
            await db.exec('reset role');
        }
    };
    assert.equal(await edit(PLAIN), 0);
    assert.equal(await edit(OTHER), 1);
    await db.query(`update profiles set archived_at = null where id = $1`, [PLAIN]);
    assert.equal(await edit(PLAIN), 1, 'unarchiving restores the rights');
    console.log('archived users have no rights checks passed');
} finally {
    await db.close();
}
