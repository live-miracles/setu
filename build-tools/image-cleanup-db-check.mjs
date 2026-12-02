// Isolated PostgreSQL check of migration 20261205020000: a member can start at
// most 30 photo uploads an hour and 200 a day, and only photos that nothing uses
// are listed for removal. Does not connect to hosted data.
// Runs as part of `npm test` (db-checks.test.mjs); to run it alone:
// node build-tools/image-cleanup-db-check.mjs /absolute/path/to/pglite/dist/index.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

try {
    await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create schema storage;
        create table storage.objects (
            id uuid primary key default gen_random_uuid(),
            bucket_id text not null, name text not null,
            created_at timestamptz not null default now()
        );
        create table public.profiles (id uuid primary key);
        create table public.inventory_types (id uuid primary key default gen_random_uuid(), image_path text not null default '');
        create table public.inventory_requests (id uuid primary key default gen_random_uuid(), image_path text not null default '');
        create table public.trash (id uuid primary key default gen_random_uuid(), kind text, snapshot jsonb not null);
        alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
        insert into profiles values ('${uuid(1)}'), ('${uuid(2)}');
    `);
    await db.exec(
        await readFile(
            new URL(
                '../supabase/migrations/20261205020000_image_upload_limit_and_cleanup.sql',
                import.meta.url,
            ),
            'utf8',
        ),
    );
    const count = async (sql) =>
        Number((await db.query(`select count(*)::int as n from ${sql}`)).rows[0].n);
    const reserve = (user) => db.query('select public.reserve_image_upload($1)', [user]);

    // --- the upload cap ------------------------------------------------------
    for (let i = 0; i < 30; i++) await reserve(uuid(1));
    await assert.rejects(reserve(uuid(1)), /too many photos/);
    await reserve(uuid(2)); // another member is not affected
    // An hour later the hourly count has emptied, but the daily limit still holds.
    await db.query(`update image_upload_log set created_at = now() - interval '2 hours'`);
    await db.query(
        `insert into image_upload_log (user_id, created_at)
         select '${uuid(1)}', now() - interval '3 hours' from generate_series(1, 170)`,
    );
    assert.equal(await count(`image_upload_log where user_id = '${uuid(1)}'`), 200);
    await assert.rejects(reserve(uuid(1)), /too many photos/);
    // A day later the allowance is back, and the old log rows are gone.
    await db.query(`update image_upload_log set created_at = now() - interval '25 hours'`);
    await reserve(uuid(1));
    assert.equal(await count(`image_upload_log where user_id = '${uuid(1)}'`), 1);

    // --- orphan photos -------------------------------------------------------
    const object = (name, age, bucket = 'request-images') =>
        db.query(
            `insert into storage.objects (bucket_id, name, created_at)
             values ($1, $2, now() - $3::interval)`,
            [bucket, name, age],
        );
    await object('u/old-orphan.png', '10 days');
    await object('u/older-orphan.png', '20 days');
    await object('u/fresh-orphan.png', '1 hour'); // may still be on a form being filled in
    await object('u/type-photo.png', '10 days');
    await object('u/request-photo.png', '10 days');
    await object('u/trashed-type.png', '10 days');
    await object('u/trashed-request.png', '10 days');
    await object('u/other-bucket.png', '10 days', 'something-else');
    await db.query(`insert into inventory_types (image_path) values ('u/type-photo.png')`);
    await db.query(`insert into inventory_requests (image_path) values ('u/request-photo.png')`);
    await db.query(`insert into trash (kind, snapshot) values ('inventory_type', $1)`, [
        JSON.stringify({ type: { image_path: 'u/trashed-type.png' } }),
    ]);
    await db.query(`insert into trash (kind, snapshot) values ('inventory_request', $1)`, [
        JSON.stringify({ request: { image_path: 'u/trashed-request.png' } }),
    ]);

    const orphans = async (...args) =>
        (await db.query('select * from public.list_orphan_images($1)', [args[0] ?? 20])).rows
            .map((row) => row.list_orphan_images)
            .sort();
    assert.deepEqual(await orphans(), ['u/old-orphan.png', 'u/older-orphan.png']);
    assert.deepEqual(await orphans(1), ['u/older-orphan.png'], 'oldest first, and limited');

    // A replaced photo becomes an orphan; a restored record's photo stops being one.
    await db.query(`update inventory_requests set image_path = 'u/new-photo.png'`);
    assert.ok((await orphans(50)).includes('u/request-photo.png'));
    await db.query(`delete from trash where kind = 'inventory_type'`);
    await db.query(`delete from inventory_types`);
    assert.ok((await orphans(50)).includes('u/trashed-type.png'));

    // Neither function is callable by the app roles, nor is the log readable.
    for (const role of ['anon', 'authenticated']) {
        for (const signature of [
            'public.reserve_image_upload(uuid)',
            'public.list_orphan_images(integer, interval)',
        ]) {
            const { rows } = await db.query(
                `select has_function_privilege($1, $2::regprocedure, 'execute') as ok`,
                [role, signature],
            );
            assert.equal(rows[0].ok, false, `${role} ${signature}`);
        }
        const { rows } = await db.query(
            `select has_table_privilege($1, 'public.image_upload_log', 'select') as ok`,
            [role],
        );
        assert.equal(rows[0].ok, false, role);
    }
    console.log('image cleanup checks passed');
} finally {
    await db.close();
}
