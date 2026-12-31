// Isolated PostgreSQL check for the nightly idle-instance job: its schedule, its
// request and who may run it; does not connect to hosted data. Runs as part of
// `npm test` (db-checks.test.mjs); to run it alone:
// node build-tools/idle-instance-check-db-check.mjs /absolute/path/to/pglite/dist/index.js
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const { PGlite } = await import(pathToFileURL(process.argv[2]).href);
const db = new PGlite();

try {
  // Stand-ins for pg_cron, pg_net and Vault.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema extensions; create schema cron; create schema net; create schema vault;
    create table cron.job (jobname text primary key, schedule text, command text);
    create function cron.schedule(text, text, text) returns bigint language sql as
      $$ insert into cron.job values ($1, $2, $3); select 1::bigint $$;
    create table net.calls (url text, headers jsonb, body jsonb);
    create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
      returns bigint language sql as
      $$ insert into net.calls values (url, headers, body); select 1::bigint $$;
    create table vault.decrypted_secrets (name text, decrypted_secret text);
  `);
  await db.exec(
    await readFile(
      new URL(
        "../supabase/migrations/20261231000000_idle_instance_check.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );

  const { rows: jobs } = await db.query("select * from cron.job");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].schedule, "30 17 * * *");

  await db.exec(jobs[0].command);
  assert.equal((await db.query("select * from net.calls")).rows.length, 0);

  await db.exec(`insert into vault.decrypted_secrets values
    ('setu_project_url', 'https://example.test/'), ('setu_email_dispatch_secret', 's3cret')`);
  await db.exec(jobs[0].command);
  const { rows: calls } = await db.query("select * from net.calls");
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].url,
    "https://example.test/functions/v1/email-dispatcher",
  );
  assert.equal(calls[0].headers["x-dispatch-secret"], "s3cret");
  assert.deepEqual(calls[0].body, { job: "idle-instances" });

  for (const role of ["anon", "authenticated"]) {
    const { rows } = await db.query(
      `select has_function_privilege('${role}', 'public.run_idle_instance_check()', 'execute') as allowed`,
    );
    assert.equal(rows[0].allowed, false);
  }
  console.log("Idle instance check: all checks passed");
} finally {
  await db.close();
}
