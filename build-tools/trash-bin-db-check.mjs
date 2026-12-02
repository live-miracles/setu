// Isolated PostgreSQL check of migration 20261203000000_trash_bin.sql: deleting
// a request, inventory type, inventory label or user keeps a snapshot that
// restores the same rows (ids, display ids, activity) without emailing again,
// and old entries are purged. Does not connect to hosted data. Runs as part of
// `npm test` (db-checks.test.mjs); to run it alone:
// node build-tools/trash-bin-db-check.mjs /absolute/path/to/pglite/dist/index.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const count = async (sql, params) => Number((await one(sql, params)).n);
const trashId = async (recordId) =>
    (await one('select id from public.trash where record_id = $1', [recordId])).id;

const ADMIN = uuid(1);
const ASHA = uuid(2);
const RAVI = uuid(3);
const CAMERA = uuid(10);
const TRIPOD = uuid(11);
const LABEL_A = uuid(20);
const LABEL_B = uuid(21);
const INV_REQ = uuid(30);
const INV_REQ_2 = uuid(31);
const PROG_REQ = uuid(40);
const PROG_REQ_2 = uuid(41);
const HALL = uuid(50);

try {
    // The slice of the schema the trash functions touch, with the same keys,
    // identity columns and foreign keys as the real tables.
    await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create schema auth;
        create table auth.users (id uuid primary key, email text);
        create schema cron;
        create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text);
        create function cron.schedule(name text, schedule text, command text) returns bigint
          language sql as $$ insert into cron.job (jobname, schedule, command)
            values (name, schedule, command) returning jobid $$;
        create function cron.unschedule(id bigint) returns boolean
          language sql as $$ delete from cron.job where jobid = id returning true $$;

        create table public.profiles (
          id uuid primary key references auth.users(id) on delete cascade,
          email text not null unique, name text not null default '',
          role text not null default 'user', phone text not null default '',
          sign_in_blocked boolean not null default false, department_id uuid
        );
        create function public.handle_new_user() returns trigger language plpgsql as $$
          begin insert into public.profiles (id, email) values (new.id, new.email); return new; end; $$;
        create trigger on_auth_user_created after insert on auth.users
          for each row execute procedure public.handle_new_user();

        create table public.places (id uuid primary key, name text not null);
        create table public.departments (
          id uuid primary key, name text not null unique, short_name text not null default ''
        );
        create table public.inventory_types (
          id uuid primary key, display_id bigint generated always as identity unique,
          brand text not null default '', name text not null, model text not null default '',
          unique (brand, name, model)
        );
        create table public.inventory_type_labels (
          id uuid primary key, display_id bigint generated always as identity unique,
          inventory_type_id uuid not null references public.inventory_types(id) on delete cascade,
          name text not null default '', unique (inventory_type_id, name)
        );
        create table public.inventory_requests (
          id uuid primary key, display_id bigint generated always as identity unique,
          name text not null, status text not null default 'draft',
          requester_id uuid not null references public.profiles(id) on delete restrict,
          department_id uuid
        );
        create table public.inventory_request_participants (
          id uuid primary key default gen_random_uuid(),
          request_id uuid not null references public.inventory_requests(id) on delete cascade,
          profile_id uuid references public.profiles(id) on delete cascade,
          external_email text
        );
        create unique index on public.inventory_request_participants (request_id, profile_id)
          where profile_id is not null;
        create table public.inventory_request_items (
          id uuid primary key default gen_random_uuid(),
          request_id uuid not null references public.inventory_requests(id) on delete cascade,
          inventory_type_id uuid not null references public.inventory_types(id) on delete restrict,
          quantity integer not null, unique (request_id, inventory_type_id)
        );
        create table public.inventory_request_item_labels (
          id uuid primary key default gen_random_uuid(),
          request_item_id uuid not null references public.inventory_request_items(id) on delete cascade,
          inventory_type_label_id uuid not null references public.inventory_type_labels(id) on delete restrict
        );
        create table public.program_requests (
          id uuid primary key, display_id bigint generated always as identity unique,
          name text not null, status text not null default 'draft',
          requester_id uuid not null references public.profiles(id) on delete restrict,
          place_id uuid references public.places(id), department_id uuid
        );
        create table public.program_request_participants (
          id uuid primary key default gen_random_uuid(),
          request_id uuid not null references public.program_requests(id) on delete cascade,
          profile_id uuid references public.profiles(id) on delete cascade,
          external_email text
        );
        create table public.program_sessions (
          id uuid primary key default gen_random_uuid(),
          request_id uuid not null references public.program_requests(id) on delete cascade,
          start_at timestamptz not null, end_at timestamptz not null
        );
        create table public.comments (
          id uuid primary key default gen_random_uuid(),
          author_id uuid references public.profiles(id) on delete restrict,
          inventory_request_id uuid references public.inventory_requests(id) on delete cascade,
          program_request_id uuid references public.program_requests(id) on delete cascade,
          message text not null, created_at timestamptz not null default now()
        );
        create table public.email_log (comment_id uuid);
        create function public.enqueue_comment_emails() returns trigger language plpgsql as $$
          begin insert into public.email_log values (new.id); return new; end; $$;
        create trigger comments_enqueue_email after insert on public.comments
          for each row execute procedure public.enqueue_comment_emails();
        create function public.delete_inventory_type_with_items(target_inventory_type_id uuid)
          returns void language sql as $$ select $$;

        insert into auth.users values
          ('${ADMIN}', 'admin@example.com'), ('${ASHA}', 'asha@example.com'), ('${RAVI}', 'ravi@example.com');
        update public.profiles set name = 'Admin', role = 'admin' where id = '${ADMIN}';
        update public.profiles set name = 'Asha', phone = '12345' where id = '${ASHA}';
        update public.profiles set name = 'Ravi', role = 'approver', sign_in_blocked = true where id = '${RAVI}';
        insert into public.places values ('${HALL}', 'Hall');
        insert into public.inventory_types (id, brand, name) values
          ('${CAMERA}', '', 'Camera'), ('${TRIPOD}', '', 'Tripod');
        insert into public.inventory_type_labels (id, inventory_type_id, name) values
          ('${LABEL_A}', '${CAMERA}', 'CAM-1'), ('${LABEL_B}', '${CAMERA}', 'CAM-2');
        insert into public.inventory_requests (id, name, requester_id) values
          ('${INV_REQ}', 'Shoot', '${ASHA}'), ('${INV_REQ_2}', 'Other shoot', '${ASHA}');
        insert into public.inventory_request_participants (request_id, profile_id) values
          ('${INV_REQ}', '${RAVI}');
        insert into public.inventory_request_items (request_id, inventory_type_id, quantity) values
          ('${INV_REQ}', '${CAMERA}', 2), ('${INV_REQ}', '${TRIPOD}', 1), ('${INV_REQ_2}', '${CAMERA}', 1);
        insert into public.inventory_request_item_labels (request_item_id, inventory_type_label_id)
          select id, '${LABEL_A}' from public.inventory_request_items
           where request_id = '${INV_REQ}' and inventory_type_id = '${CAMERA}';
        insert into public.comments (author_id, inventory_request_id, message) values
          ('${ASHA}', '${INV_REQ}', 'Please bring batteries');
        insert into public.program_requests (id, name, status, requester_id, place_id) values
          ('${PROG_REQ}', 'Morning program', 'approved', '${ASHA}', '${HALL}');
        insert into public.program_sessions (request_id, start_at, end_at) values
          ('${PROG_REQ}', '2026-12-10 09:00Z', '2026-12-10 10:00Z');
    `);
    await db.exec(
        await readFile(
            new URL('../supabase/migrations/20261203000000_trash_bin.sql', import.meta.url),
            'utf8',
        ),
    );
    await db.exec(
        await readFile(
            new URL(
                '../supabase/migrations/20261205060000_trash_deletion_limit.sql',
                import.meta.url,
            ),
            'utf8',
        ),
    );
    assert.equal(
        await count(`select count(*) n from cron.job where jobname = 'setu-purge-trash'`),
        1,
    );
    await db.exec('delete from public.email_log');

    // --- an inventory request round-trips with everything that belongs to it
    const before = await one('select display_id from public.inventory_requests where id = $1', [
        INV_REQ,
    ]);
    await db.query(`select public.trash_request('inventory', $1, $2)`, [INV_REQ, ADMIN]);
    assert.equal(
        await count('select count(*) n from public.inventory_requests where id = $1', [INV_REQ]),
        0,
    );
    assert.equal(await count('select count(*) n from public.comments'), 0, 'activity cascades');
    const entry = await one('select * from public.trash where record_id = $1', [INV_REQ]);
    assert.equal(entry.kind, 'inventory_request');
    assert.equal(entry.name, 'Shoot');
    assert.equal(entry.detail, 'Asha', 'the requester is shown with the entry');
    assert.equal(entry.deleted_by, ADMIN);

    const restored = await one('select public.restore_from_trash($1) r', [entry.id]);
    assert.deepEqual(restored.r, { kind: 'inventory_request', recordId: INV_REQ });
    assert.equal(
        (await one('select display_id from public.inventory_requests where id = $1', [INV_REQ]))
            .display_id,
        before.display_id,
        'same display id',
    );
    assert.equal(
        await count('select count(*) n from public.inventory_request_items where request_id = $1', [
            INV_REQ,
        ]),
        2,
    );
    assert.equal(await count('select count(*) n from public.inventory_request_item_labels'), 1);
    assert.equal(await count('select count(*) n from public.inventory_request_participants'), 1);
    assert.equal(await count('select count(*) n from public.comments'), 1);
    assert.equal(
        await count('select count(*) n from public.email_log'),
        0,
        'restored activity is not emailed again',
    );
    assert.equal(
        await count('select count(*) n from public.trash'),
        0,
        'the entry leaves the trash',
    );
    await db.query(
        `insert into public.comments (author_id, inventory_request_id, message) values ($1, $2, 'new')`,
        [ASHA, INV_REQ],
    );
    assert.equal(
        await count('select count(*) n from public.email_log'),
        1,
        'new comments still email',
    );

    // --- a label in use cannot be deleted; an unused one round-trips
    await assert.rejects(
        db.query(`select public.trash_inventory_label($1, $2)`, [LABEL_A, ADMIN]),
        /used by an inventory request/,
    );
    const labelId = (
        await one('select display_id from public.inventory_type_labels where id = $1', [LABEL_B])
    ).display_id;
    await db.query(`select public.trash_inventory_label($1, $2)`, [LABEL_B, ADMIN]);
    assert.equal(
        (await one('select detail from public.trash where record_id = $1', [LABEL_B])).detail,
        'Camera',
    );
    await db.query('select public.restore_from_trash($1)', [await trashId(LABEL_B)]);
    assert.equal(
        (await one('select display_id from public.inventory_type_labels where id = $1', [LABEL_B]))
            .display_id,
        labelId,
        'a restored label keeps its QR number',
    );

    // --- a type that requests use cannot be deleted (it is archived instead)
    await assert.rejects(
        db.query(`select public.trash_inventory_type($1, $2)`, [CAMERA, ADMIN]),
        /Archive it instead/,
    );
    // Once its requests are gone it can: it takes its labels with it.
    await db.query(`select public.trash_request('inventory', $1, $2)`, [INV_REQ, ADMIN]);
    await db.query(`select public.trash_request('inventory', $1, $2)`, [INV_REQ_2, ADMIN]);
    await db.query(`select public.trash_inventory_type($1, $2)`, [CAMERA, ADMIN]);
    assert.equal(await count('select count(*) n from public.inventory_type_labels'), 0);
    // While its type is in the trash, a request using it cannot be restored.
    await assert.rejects(
        db.query('select public.restore_from_trash($1)', [await trashId(INV_REQ_2)]),
        /Restore it from the trash first/,
    );
    await db.query('select public.restore_from_trash($1)', [await trashId(CAMERA)]);
    assert.equal(await count('select count(*) n from public.inventory_type_labels'), 2);
    assert.equal(
        (await one('select display_id from public.inventory_type_labels where id = $1', [LABEL_B]))
            .display_id,
        labelId,
        'labels restored with their type keep their QR numbers',
    );
    await db.query('select public.restore_from_trash($1)', [await trashId(INV_REQ)]);
    await db.query('select public.restore_from_trash($1)', [await trashId(INV_REQ_2)]);
    assert.equal(
        await count(
            `select count(*) n from public.inventory_request_items where inventory_type_id = $1`,
            [CAMERA],
        ),
        2,
    );
    assert.equal(
        await count('select count(*) n from public.inventory_request_item_labels'),
        1,
        'the restored request gets its label assignment back',
    );

    // A new type with the same name blocks restoring the old one.
    const LENS = uuid(13);
    await db.query(`insert into public.inventory_types (id, name) values ($1, 'Lens')`, [LENS]);
    await db.query(`select public.trash_inventory_type($1, $2)`, [LENS, ADMIN]);
    await db.query(`insert into public.inventory_types (id, name) values ($1, 'Lens')`, [uuid(12)]);
    await assert.rejects(
        db.query('select public.restore_from_trash($1)', [await trashId(LENS)]),
        /same name already exists/,
    );
    assert.equal(
        await count('select count(*) n from public.trash where record_id = $1', [LENS]),
        1,
        'a failed restore keeps the entry',
    );

    // --- an approved program is refused while its place was taken meanwhile
    await db.query(`select public.trash_request('program', $1, $2)`, [PROG_REQ, ADMIN]);
    await db.exec(`
        insert into public.program_requests (id, name, status, requester_id, place_id) values
          ('${PROG_REQ_2}', 'Clash', 'approved', '${ASHA}', '${HALL}');
        insert into public.program_sessions (request_id, start_at, end_at) values
          ('${PROG_REQ_2}', '2026-12-10 10:30Z', '2026-12-10 11:00Z');
    `);
    await assert.rejects(
        db.query('select public.restore_from_trash($1)', [await trashId(PROG_REQ)]),
        /another program is now scheduled/,
    );
    await db.query('delete from public.program_requests where id = $1', [PROG_REQ_2]);
    await db.query('select public.restore_from_trash($1)', [await trashId(PROG_REQ)]);
    assert.equal(
        await count('select count(*) n from public.program_sessions where request_id = $1', [
            PROG_REQ,
        ]),
        1,
    );

    // --- a user: snapshot, identity deleted (by the edge function), recreated, restored
    const userEntry = (await one('select public.trash_user($1, $2) id', [RAVI, ADMIN])).id;
    await db.query('delete from auth.users where id = $1', [RAVI]);
    assert.equal(await count('select count(*) n from public.inventory_request_participants'), 0);
    await assert.rejects(
        db.query('select public.restore_user_from_trash($1)', [userEntry]),
        /has not been recreated/,
    );
    await db.query(`insert into auth.users values ($1, 'ravi@example.com')`, [RAVI]);
    await db.query('select public.restore_user_from_trash($1)', [userEntry]);
    const ravi = await one('select * from public.profiles where id = $1', [RAVI]);
    assert.equal(ravi.name, 'Ravi');
    assert.equal(ravi.role, 'approver');
    assert.equal(ravi.sign_in_blocked, true);
    assert.equal(
        await count(
            'select count(*) n from public.inventory_request_participants where profile_id = $1',
            [RAVI],
        ),
        1,
    );
    await assert.rejects(
        db.query('select public.restore_from_trash($1)', [userEntry]),
        /no longer in the trash/,
    );

    // --- a department nobody uses round-trips; a used one is refused
    const DEPT = uuid(60);
    await db.query(`insert into public.departments values ($1, 'Studio', 'STU')`, [DEPT]);
    await db.query('update public.profiles set department_id = $1 where id = $2', [DEPT, ASHA]);
    await assert.rejects(
        db.query('select public.trash_department($1, $2)', [DEPT, ADMIN]),
        /Archive it instead/,
    );
    await db.query('update public.profiles set department_id = null where id = $1', [ASHA]);
    await db.query('select public.trash_department($1, $2)', [DEPT, ADMIN]);
    assert.equal(
        (await one('select detail from public.trash where record_id = $1', [DEPT])).detail,
        'STU',
    );
    await db.query('select public.restore_from_trash($1)', [await trashId(DEPT)]);
    assert.equal(await count('select count(*) n from public.departments where id = $1', [DEPT]), 1);

    // --- purge after 30 days
    await db.exec(`update public.trash set deleted_at = now() - interval '31 days'`);
    await db.query(`select public.trash_inventory_label($1, $2)`, [LABEL_B, ADMIN]);
    await db.query('select public.purge_trash()');
    assert.deepEqual(
        (await db.query('select kind from public.trash')).rows.map((row) => row.kind),
        ['inventory_label'],
        'only entries older than 30 days are purged',
    );

    // --- only the service role reaches the trash
    for (const role of ['anon', 'authenticated']) {
        assert.equal(
            (await one(`select has_table_privilege('${role}', 'public.trash', 'select') ok`)).ok,
            false,
        );
        assert.equal(
            (
                await one(
                    `select has_function_privilege('${role}', 'public.restore_from_trash(uuid)', 'execute') ok`,
                )
            ).ok,
            false,
        );
    }
    assert.equal(
        (
            await one(
                `select has_function_privilege('service_role', 'public.trash_request(text, uuid, uuid)', 'execute') ok`,
            )
        ).ok,
        true,
    );
    // --- a member who is not an Admin can delete 30 requests a day -------------
    await db.query(
        `insert into public.inventory_requests (id, name, requester_id)
         select gen_random_uuid(), 'Draft ' || n, $1 from generate_series(1, 33) n`,
        [ASHA],
    );
    const drafts = (
        await db.query(
            `select id from public.inventory_requests where name like 'Draft %' order by name`,
        )
    ).rows.map((row) => row.id);
    const trashRequest = (id, actor) =>
        db.query(`select public.trash_request('inventory', $1, $2)`, [id, actor]);
    for (const id of drafts.slice(0, 30)) await trashRequest(id, ASHA);
    await assert.rejects(trashRequest(drafts[30], ASHA), /too many requests/);
    assert.equal(
        await count('select count(*) n from public.inventory_requests where id = $1', [drafts[30]]),
        1,
        'the refused request is still there',
    );
    // Another member is not affected, an Admin is not limited, and a day later the
    // allowance is back.
    await trashRequest(drafts[30], RAVI);
    await trashRequest(drafts[31], ADMIN);
    await db.query(
        `update public.trash set deleted_at = now() - interval '2 days' where deleted_by = $1`,
        [ASHA],
    );
    await trashRequest(drafts[32], ASHA);

    console.log('trash bin SQL check passed');
} finally {
    await db.close();
}
