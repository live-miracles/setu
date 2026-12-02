// Isolated PostgreSQL check of migration 20261205000000: an inventory request
// and a program request can never share an id. Does not connect to hosted data.
// Runs as part of `npm test` (db-checks.test.mjs); to run it alone:
// node build-tools/request-ids-across-kinds-db-check.mjs /absolute/path/to/pglite/dist/index.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

try {
    await db.exec(`
        create role anon; create role authenticated; create role service_role;
        alter default privileges in schema public grant execute on functions
          to anon, authenticated, service_role;
        create table public.inventory_requests (
          id uuid primary key default gen_random_uuid(), requester_id uuid not null
        );
        create table public.program_requests (like public.inventory_requests including all);
    `);
    await db.exec(
        await readFile(
            new URL(
                '../supabase/migrations/20261205000000_request_ids_unique_across_kinds.sql',
                import.meta.url,
            ),
            'utf8',
        ),
    );

    // The save functions' create: insert, or find the caller's own row on a replay.
    const create = (table, id, requester) =>
        db.query(
            `insert into public.${table} (id, requester_id) values ($1, $2)
             on conflict (id) do nothing returning id`,
            [id, requester],
        );
    const count = async (table) =>
        Number((await db.query(`select count(*)::int as n from public.${table}`)).rows[0].n);

    // A program's id cannot be taken by an inventory request, nor the other way round.
    await create('program_requests', uuid(100), uuid(1));
    await assert.rejects(create('inventory_requests', uuid(100), uuid(2)), /already in use/);
    await create('inventory_requests', uuid(200), uuid(2));
    await assert.rejects(create('program_requests', uuid(200), uuid(1)), /already in use/);
    assert.equal(await count('inventory_requests'), 1);
    assert.equal(await count('program_requests'), 1);

    // A replayed create of the same kind still reaches on conflict and is a no-op.
    assert.equal((await create('inventory_requests', uuid(200), uuid(2))).rows.length, 0);
    assert.equal((await create('program_requests', uuid(100), uuid(1))).rows.length, 0);

    // Fresh ids of either kind are unaffected, generated ones included.
    await create('inventory_requests', uuid(300), uuid(2));
    await create('program_requests', uuid(400), uuid(1));
    await db.query(`insert into public.inventory_requests (requester_id) values ($1)`, [uuid(1)]);
    assert.equal(await count('inventory_requests'), 3);
    assert.equal(await count('program_requests'), 2);

    // The trigger function is not callable by the app roles.
    for (const role of ['anon', 'authenticated']) {
        const { rows } = await db.query(
            `select has_function_privilege($1, $2::regprocedure, 'execute') as ok`,
            [role, 'public.refuse_request_id_of_other_kind()'],
        );
        assert.equal(rows[0].ok, false, role);
    }
    console.log('request id across kinds checks passed');
} finally {
    await db.close();
}
