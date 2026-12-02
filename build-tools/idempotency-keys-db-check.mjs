// Isolated PostgreSQL check of migration 20261205000000: the database generates
// every request and comment id, and the browser's id for a create is only an
// idempotency key, unique per requester (per author for a comment). Does not
// connect to hosted data. Runs as part of `npm test` (db-checks.test.mjs); to run
// it alone: node build-tools/idempotency-keys-db-check.mjs /absolute/path/to/pglite/dist/index.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const KEY = uuid(900);

try {
    await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create type public.inventory_request_status as enum ('draft', 'submitted', 'approved', 'rejected', 'issued', 'cancelled', 'closed');
        create type public.program_request_status as enum ('draft', 'submitted', 'approved', 'rejected', 'cancelled');
        create type public.return_condition as enum ('returned', 'damaged', 'missing');
        create table public.profiles (id uuid primary key);
        create table public.departments (id uuid primary key);
        create table public.places (id uuid primary key);
        create table public.inventory_types (id uuid primary key);
        create table public.inventory_type_labels (id uuid primary key);
        create table public.inventory_requests (
            id uuid primary key default gen_random_uuid(), name text not null,
            requester_id uuid not null references profiles(id),
            start_date date not null, end_date date not null,
            status inventory_request_status not null default 'draft',
            image_path text not null default '', department_id uuid references departments(id),
            lead_email text not null default ''
        );
        create table public.inventory_request_participants (
            id uuid primary key default gen_random_uuid(),
            request_id uuid not null references inventory_requests(id) on delete cascade,
            profile_id uuid references profiles(id), external_email text
        );
        create table public.inventory_request_items (
            id uuid primary key default gen_random_uuid(),
            request_id uuid not null references inventory_requests(id) on delete cascade,
            inventory_type_id uuid not null references inventory_types(id),
            quantity integer not null, return_condition return_condition
        );
        create table public.inventory_request_item_labels (
            id uuid primary key default gen_random_uuid(),
            request_item_id uuid not null references inventory_request_items(id) on delete cascade,
            inventory_type_label_id uuid not null references inventory_type_labels(id)
        );
        create table public.program_requests (
            id uuid primary key default gen_random_uuid(), name text not null,
            language text not null, program_type text not null,
            requester_id uuid not null references profiles(id),
            status program_request_status not null default 'draft',
            place_id uuid references places(id), department_id uuid references departments(id),
            lead_email text not null default ''
        );
        create table public.program_request_participants (
            id uuid primary key default gen_random_uuid(),
            request_id uuid not null references program_requests(id) on delete cascade,
            profile_id uuid references profiles(id), external_email text
        );
        create table public.program_sessions (
            id uuid primary key default gen_random_uuid(),
            request_id uuid not null references program_requests(id) on delete cascade,
            name text not null default '', session_type text not null,
            start_at timestamptz not null, end_at timestamptz not null
        );
        create table public.comments (
            id uuid primary key default gen_random_uuid(),
            author_id uuid references profiles(id), message text not null default ''
        );
        -- The activity log is not what this check is about.
        create function public.record_request_edit(text, uuid, uuid, jsonb) returns void
            language sql as 'select';
        alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
        grant usage on schema public to service_role;
        grant all on all tables in schema public to service_role;
    `);
    // Rows that exist before the migration get a random key.
    await db.exec(`
        insert into profiles values ('${uuid(1)}'), ('${uuid(2)}');
        insert into departments values ('${uuid(1)}');
        insert into places values ('${uuid(1)}');
        insert into inventory_types values ('${uuid(1)}');
        insert into inventory_requests (name, requester_id, start_date, end_date)
            values ('Old', '${uuid(1)}', '2026-01-01', '2026-01-02'),
                   ('Older', '${uuid(1)}', '2026-01-01', '2026-01-02');
    `);
    await db.exec(
        await readFile(
            new URL(
                '../supabase/migrations/20261205000000_idempotency_keys_not_client_ids.sql',
                import.meta.url,
            ),
            'utf8',
        ),
    );
    const count = async (sql, params = []) =>
        Number((await db.query(`select count(*)::int as n from ${sql}`, params)).rows[0].n);
    assert.equal(await count('inventory_requests'), 2);
    assert.equal(await count('inventory_requests where idempotency_key is not null'), 2);

    // --- inventory -----------------------------------------------------------
    const inventoryFields = (extra = {}) => ({
        name: 'Cameras',
        requester_id: uuid(1),
        start_date: '2026-12-01',
        end_date: '2026-12-03',
        department_id: uuid(1),
        lead_email: 'lead@example.com',
        ...extra,
    });
    const items = [
        { inventory_type_id: uuid(1), quantity: 2, return_condition: null, label_ids: [] },
    ];
    const participants = [{ profile_id: null, external_email: 'guest@example.com' }];
    // A create passes no id: the database generates it and returns it.
    const saveInventory = async (fields) =>
        (
            await db.query(
                'select public.save_inventory_request_tx($1, $2, $3, $4, $5, $6) as id',
                [
                    'create',
                    null,
                    JSON.stringify(fields),
                    JSON.stringify(items),
                    JSON.stringify(participants),
                    'draft',
                ],
            )
        ).rows[0].id;

    const first = await saveInventory(inventoryFields({ idempotency_key: KEY }));
    assert.notEqual(first, KEY, 'the client key is never the request id');
    assert.equal(await count('inventory_requests'), 3);
    assert.equal(await count('inventory_request_items where request_id = $1', [first]), 1);

    // A replay (same requester, same key) returns that request and writes nothing.
    const replay = await saveInventory(inventoryFields({ idempotency_key: KEY }));
    assert.equal(replay, first);
    assert.equal(await count('inventory_requests'), 3);
    assert.equal(await count('inventory_request_items where request_id = $1', [first]), 1);
    assert.equal(await count('inventory_request_participants where request_id = $1', [first]), 1);

    // Another requester sending the same key gets a request of their own and
    // cannot reach the first one.
    const other = await saveInventory(
        inventoryFields({ idempotency_key: KEY, requester_id: uuid(2) }),
    );
    assert.notEqual(other, first);
    assert.equal(await count('inventory_requests'), 4);
    assert.equal(
        await count('inventory_requests where id = $1 and requester_id = $2', [first, uuid(1)]),
        1,
    );

    // With no key, every create is a new request.
    const a = await saveInventory(inventoryFields());
    const b = await saveInventory(inventoryFields());
    assert.notEqual(a, b);
    assert.equal(await count('inventory_requests'), 6);

    // --- programs ------------------------------------------------------------
    const programFields = (extra = {}) => ({
        name: 'Talk',
        language: 'English',
        program_type: 'Other',
        requester_id: uuid(1),
        place_id: uuid(1),
        department_id: uuid(1),
        lead_email: 'lead@example.com',
        ...extra,
    });
    const session = (start, end) => ({
        name: '',
        session_type: 'Talk',
        start_at: start,
        end_at: end,
    });
    const saveProgram = async (fields, sessions) =>
        (
            await db.query('select public.save_program_request_tx($1, $2, $3, $4, $5, $6) as id', [
                'create',
                null,
                JSON.stringify(fields),
                JSON.stringify(sessions),
                '[]',
                'draft',
            ])
        ).rows[0].id;

    const approved = await saveProgram(programFields({ idempotency_key: uuid(901) }), [
        session('2026-12-10T10:00:00Z', '2026-12-10T12:00:00Z'),
    ]);
    await db.query(`update program_requests set status = 'approved' where id = $1`, [approved]);

    // A create has no id yet, and the place rule still applies to it.
    await assert.rejects(
        saveProgram(programFields({ idempotency_key: KEY }), [
            session('2026-12-10T12:30:00Z', '2026-12-10T13:30:00Z'),
        ]),
        /place is unavailable/,
    );
    assert.equal(await count('program_requests'), 1);
    const draft = await saveProgram(programFields({ idempotency_key: KEY }), [
        session('2026-12-10T13:00:00Z', '2026-12-10T14:00:00Z'),
    ]);
    assert.equal(await count('program_sessions where request_id = $1', [draft]), 1);
    const programReplay = await saveProgram(programFields({ idempotency_key: KEY }), [
        session('2026-12-10T13:00:00Z', '2026-12-10T14:00:00Z'),
    ]);
    assert.equal(programReplay, draft);
    assert.equal(await count('program_requests'), 2);
    assert.equal(await count('program_sessions where request_id = $1', [draft]), 1);

    // Ids are unique across the two kinds, because the database picks them.
    assert.equal(
        await count(
            '(select id from inventory_requests union all select id from program_requests) ids',
        ),
        await count(
            '(select id from inventory_requests union select id from program_requests) ids',
        ),
    );

    // --- comments ------------------------------------------------------------
    const comment = (author, key) =>
        key
            ? db.query(
                  'insert into comments (author_id, idempotency_key, message) values ($1, $2, $3)',
                  [author, key, 'hi'],
              )
            : db.query('insert into comments (author_id, message) values ($1, $2)', [author, 'hi']);
    await comment(uuid(1), KEY);
    await assert.rejects(comment(uuid(1), KEY), /comments_idempotency_key_unique/);
    await comment(uuid(2), KEY); // another author's identical key is a different comment
    await comment(uuid(1), null);
    await comment(uuid(1), null);
    assert.equal(await count('comments'), 4);

    console.log('idempotency key checks passed');
} finally {
    await db.close();
}
