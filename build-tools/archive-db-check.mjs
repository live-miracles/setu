// Isolated PostgreSQL check of migration 20261203010000_archive.sql: every
// archivable table gets an archived_at column, a department in use can no
// longer be deleted, and a signed-in user cannot archive or unarchive their own
// profile through the Data API. Does not connect
// to hosted data. Runs as part of `npm test` (db-checks.test.mjs); to run it
// alone: node build-tools/archive-db-check.mjs /absolute/path/to/pglite/dist/index.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const ME = '00000000-0000-4000-8000-000000000001';
const DEPT_USER = '00000000-0000-4000-8000-000000000011';
const DEPT_REQUEST = '00000000-0000-4000-8000-000000000012';
const DEPT_FREE = '00000000-0000-4000-8000-000000000013';

try {
    await db.exec(`
        create role authenticated; create role service_role;
        create table public.inventory_types (id uuid primary key);
        create table public.inventory_type_labels (id uuid primary key);
        create table public.program_types (name text primary key);
        create table public.program_languages (name text primary key);
        create table public.session_types (name text primary key);
        create table public.departments (id uuid primary key, name text not null);
        create table public.profiles (
          id uuid primary key, email text not null, role text not null default 'user',
          name text not null default '', sign_in_blocked boolean not null default false,
          department_id uuid references public.departments(id) on delete set null
        );
        create table public.inventory_requests (
          id uuid primary key,
          department_id uuid references public.departments(id) on delete set null
        );
        create table public.program_requests (
          id uuid primary key,
          department_id uuid references public.departments(id) on delete set null
        );
        create function public.protect_profile_security_fields() returns trigger
          language plpgsql as $$ begin return new; end; $$;
        create trigger profiles_protect_security_fields before update on public.profiles
          for each row execute procedure public.protect_profile_security_fields();
        grant usage on schema public to authenticated, service_role;
        grant select, update on public.profiles to authenticated, service_role;
        insert into public.departments values
          ('${DEPT_USER}', 'Used by a user'), ('${DEPT_REQUEST}', 'Used by a request'),
          ('${DEPT_FREE}', 'Unused');
        insert into public.profiles (id, email, department_id)
          values ('${ME}', 'me@example.org', '${DEPT_USER}');
        insert into public.program_requests values ('${ME}', '${DEPT_REQUEST}');
    `);
    await db.exec(
        await readFile(
            new URL('../supabase/migrations/20261203010000_archive.sql', import.meta.url),
            'utf8',
        ),
    );

    for (const table of [
        'inventory_types',
        'inventory_type_labels',
        'profiles',
        'departments',
        'program_types',
        'program_languages',
        'session_types',
    ]) {
        const column = await db.query(
            `select 1 from information_schema.columns where table_name = $1 and column_name = 'archived_at'`,
            [table],
        );
        assert.equal(column.rows.length, 1, `${table}.archived_at`);
    }

    // A department in use is no longer cleared from its users and requests.
    for (const id of [DEPT_USER, DEPT_REQUEST]) {
        await assert.rejects(
            db.query('delete from public.departments where id = $1', [id]),
            (error) => error.code === '23001', // restrict_violation
        );
    }
    assert.equal(
        (await db.query('select department_id from public.profiles')).rows[0].department_id,
        DEPT_USER,
    );
    await db.query('delete from public.departments where id = $1', [DEPT_FREE]);

    await db.exec('set role authenticated');
    await db.exec(`update public.profiles set name = 'Me' where id = '${ME}'`);
    await assert.rejects(
        db.exec(`update public.profiles set archived_at = now() where id = '${ME}'`),
        /administrator/,
    );
    await db.exec('reset role; set role service_role');
    await db.exec(`update public.profiles set archived_at = now() where id = '${ME}'`);
    await db.exec('reset role; set role authenticated');
    await assert.rejects(
        db.exec(`update public.profiles set archived_at = null where id = '${ME}'`),
        /administrator/,
        'an archived user cannot unarchive themselves',
    );
    console.log('archive SQL check passed');
} finally {
    await db.close();
}
