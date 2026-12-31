// Isolated PostgreSQL check that refusing to issue a unit that is still out names
// the unit and the request holding it; does not connect to hosted data. Runs as
// part of `npm test` (db-checks.test.mjs); to run it alone:
// node build-tools/issue-unit-clash-db-check.mjs /absolute/path/to/pglite/dist/index.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const APPROVER = uuid(1);
const WANTED = uuid(20);

try {
    await db.exec(`
        create type public.user_role as enum ('admin', 'approver', 'viewer', 'user');
        create type public.inventory_request_status as enum ('draft', 'submitted', 'rejected', 'issued', 'cancelled', 'closed');
        create table public.profiles (id uuid primary key, role user_role not null, email text not null);
        create table public.inventory_types (
            id uuid primary key, brand text not null, name text not null, total_quantity integer
        );
        create table public.inventory_type_labels (
            id uuid primary key, inventory_type_id uuid not null, name text not null,
            display_id bigint not null
        );
        create table public.inventory_requests (
            id uuid primary key, display_id bigint not null, name text not null,
            requester_id uuid not null, status inventory_request_status not null,
            lead_email text not null default ''
        );
        create table public.inventory_request_participants (
            request_id uuid, profile_id uuid, external_email text
        );
        create table public.inventory_request_items (
            id uuid primary key, request_id uuid not null, inventory_type_id uuid not null,
            quantity integer not null, return_condition text
        );
        create table public.inventory_request_item_labels (
            request_item_id uuid not null, inventory_type_label_id uuid not null
        );
        create table public.comments (
            inventory_request_id uuid, author_id uuid, message text, kind text, data jsonb
        );
    `);
    await db.exec(
        await readFile(
            new URL(
                '../supabase/migrations/20261207000000_name_clashing_units_on_issue.sql',
                import.meta.url,
            ),
            'utf8',
        ),
    );

    await db.exec(`
        insert into profiles values ('${APPROVER}', 'approver', 'approver@example.org');
        insert into inventory_types values
            ('${uuid(10)}', 'Acme', 'Microphone', 10), ('${uuid(11)}', '', 'Tripod', 10);
        insert into inventory_type_labels values
            ('${uuid(30)}', '${uuid(10)}', 'Lapel A', 1),
            ('${uuid(31)}', '${uuid(11)}', '', 2),
            ('${uuid(32)}', '${uuid(10)}', 'Lapel B', 3);
    `);
    // Two requests hold one unit each; a third, closed one has returned its unit.
    const request = async (id, number, name, status, units) => {
        await db.query('insert into inventory_requests values ($1, $2, $3, $4, $5)', [
            id,
            number,
            name,
            APPROVER,
            status,
        ]);
        for (const [index, [type, unit]] of units.entries()) {
            const item = uuid(number * 100 + index);
            await db.query('insert into inventory_request_items values ($1, $2, $3, 1, null)', [
                item,
                id,
                type,
            ]);
            await db.query('insert into inventory_request_item_labels values ($1, $2)', [
                item,
                unit,
            ]);
        }
    };
    await request(uuid(21), 7, 'Evening talk', 'issued', [[uuid(10), uuid(30)]]);
    await request(uuid(22), 8, 'Studio shoot', 'issued', [[uuid(11), uuid(31)]]);
    await request(uuid(23), 9, 'Last week', 'closed', [[uuid(10), uuid(32)]]);
    await request(WANTED, 12, 'Morning class', 'submitted', [
        [uuid(10), uuid(30)],
        [uuid(11), uuid(31)],
        [uuid(10), uuid(32)],
    ]);

    const issue = () =>
        db.query("select public.perform_inventory_request_action_tx($1, 'issue', $2, '')", [
            WANTED,
            APPROVER,
        ]);
    await assert.rejects(issue, (error) => {
        assert.equal(
            error.message,
            'Unable to issue inventory request. The following unit(s) are already issued:\n' +
                '- Acme · Microphone, unit Lapel A: issued on REQ-7 (Evening talk)\n' +
                '- Tripod, unit #2: issued on REQ-8 (Studio shoot)',
        );
        return true;
    });

    await db.exec("update inventory_requests set status = 'closed' where status = 'issued'");
    const issued = await issue();
    assert.equal(issued.rows[0].perform_inventory_request_action_tx, 'issued');

    console.log('issuing a unit that is still out names it and its request: passed');
} finally {
    await db.close();
}
