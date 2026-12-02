// Isolated PostgreSQL check of migration 20261205010000: a member can post at
// most 10 comments a minute and 100 a day, however the comment arrives, and
// deleting comments does not reset the count. Does not connect to hosted data.
// Runs as part of `npm test` (db-checks.test.mjs); to run it alone:
// node build-tools/comment-rate-limit-db-check.mjs /absolute/path/to/pglite/dist/index.js
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

try {
    await db.exec(`
        create role anon; create role authenticated; create role service_role;
        create table public.profiles (id uuid primary key);
        create table public.comments (
            id uuid primary key default gen_random_uuid(),
            author_id uuid references profiles(id),
            kind text not null default 'comment',
            message text not null default ''
        );
        alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
        insert into profiles values ('${uuid(1)}'), ('${uuid(2)}');
    `);
    await db.exec(
        await readFile(
            new URL(
                '../supabase/migrations/20261205010000_comment_rate_limit.sql',
                import.meta.url,
            ),
            'utf8',
        ),
    );
    await db.exec(
        await readFile(
            new URL(
                '../supabase/migrations/20261205090000_comment_ids_are_generated_for_members.sql',
                import.meta.url,
            ),
            'utf8',
        ),
    );
    const post = (author, kind = 'comment') =>
        db.query('insert into comments (author_id, kind) values ($1, $2)', [author, kind]);
    const count = async (sql) =>
        Number((await db.query(`select count(*)::int as n from ${sql}`)).rows[0].n);

    // Ten in a minute are fine, the eleventh is refused and not stored.
    for (let i = 0; i < 10; i++) await post(uuid(1));
    await assert.rejects(post(uuid(1)), /commenting too fast/);
    assert.equal(await count('comments'), 10);

    // Another member is not affected, nor are status and edit events or
    // comments with no author (written by the database itself).
    await post(uuid(2));
    for (let i = 0; i < 12; i++) await post(uuid(1), 'status');
    for (let i = 0; i < 12; i++) await post(null);

    // Deleting the comments (a deleted draft takes its comments with it) does not
    // give the member a fresh allowance.
    await db.query('delete from comments');
    await assert.rejects(post(uuid(1)), /commenting too fast/);

    // A minute later the per-minute count has emptied...
    await db.query(`update comment_rate_log set created_at = now() - interval '2 minutes'`);
    for (let i = 0; i < 10; i++) await post(uuid(1));
    // ...but the daily limit still holds: 100 in a day, and 10 in the last minute.
    await db.query(`update comment_rate_log set created_at = now() - interval '2 hours'`);
    await db.query(
        `insert into comment_rate_log (author_id, created_at)
         select '${uuid(1)}', now() - interval '3 hours' from generate_series(1, 80)`,
    );
    assert.equal(await count(`comment_rate_log where author_id = '${uuid(1)}'`), 100);
    await assert.rejects(post(uuid(1)), /commenting too fast/);
    // A day later the allowance is back, and the old log rows are gone.
    await db.query(`update comment_rate_log set created_at = now() - interval '25 hours'`);
    await post(uuid(1));
    assert.equal(await count(`comment_rate_log where author_id = '${uuid(1)}'`), 1);

    // Comments put back by a restore from the trash are not counted.
    await db.exec(`select set_config('setu.restoring', 'on', false)`);
    for (let i = 0; i < 30; i++) await post(uuid(1));
    await db.exec(`select set_config('setu.restoring', 'off', false)`);

    // A member posting straight through the Data API cannot choose the comment's id,
    // while the database's own writes (a restore from the trash) keep theirs.
    await db.exec(`
        grant usage on schema public to authenticated;
        grant select, insert on public.comments to authenticated;
        grant select on public.profiles to authenticated;
    `);
    await db.exec('delete from comments');
    await db.exec(`set role authenticated`);
    try {
        await db.query('insert into comments (id, author_id, message) values ($1, $2, $3)', [
            uuid(900),
            uuid(2),
            'chosen id',
        ]);
    } finally {
        await db.exec('reset role');
    }
    assert.equal(await count(`comments where id = '${uuid(900)}'`), 0, 'the chosen id is not used');
    assert.equal(await count('comments'), 1);
    await db.query('insert into comments (id, author_id, message) values ($1, $2, $3)', [
        uuid(901),
        uuid(2),
        'restored',
    ]);
    assert.equal(await count(`comments where id = '${uuid(901)}'`), 1);

    // The trigger function is not callable by the app roles, and the log is not
    // readable by them.
    for (const role of ['anon', 'authenticated']) {
        const { rows } = await db.query(
            `select has_function_privilege($1, 'public.limit_comment_rate()', 'execute') as fn,
                    has_table_privilege($1, 'public.comment_rate_log', 'select') as tbl`,
            [role],
        );
        assert.equal(rows[0].fn, false, role);
        assert.equal(rows[0].tbl, false, role);
    }
    console.log('comment rate limit checks passed');
} finally {
    await db.close();
}
