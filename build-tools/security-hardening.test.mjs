import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { transform } from 'esbuild';
import { fakeClient, loadBundle } from './test-support.mjs';

const rootUrl = new URL('../', import.meta.url);

async function importSource(path, prelude = '') {
    const source = (await readFile(new URL(path, rootUrl), 'utf8')).replace(
        /^import[\s\S]*?;\r?\n/gm,
        '',
    );
    const { code } = await transform(prelude + source, { loader: 'ts', format: 'esm' });
    return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('API distinguishes missing credentials from missing server configuration', async () => {
    const environment = {
        SETU_APP_ORIGIN: 'https://app.example.test',
        SUPABASE_URL: 'https://project.example.test',
        SUPABASE_PUBLISHABLE_KEY: 'publishable-key',
        SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    };
    globalThis.__handlerEnvironment = environment;
    const handler = await importSource(
        'supabase/functions/api/handler.ts',
        `const Deno = { env: { get: (name) => globalThis.__handlerEnvironment[name] || '' } };
         const createClient = () => { throw new Error('authentication client must not be created'); };\n`,
    );
    const context = (headers = {}) => ({
        req: {
            raw: new Request('https://api.example.test/functions/v1/api/whoAmI', {
                method: 'POST',
                headers,
                body: '{}',
            }),
        },
    });

    const missingCredentials = await handler.handleApiRequest(context());
    assert.equal(missingCredentials.status, 401);
    assert.deepEqual(await missingCredentials.json(), { error: 'Authentication is required.' });

    environment.SUPABASE_URL = '';
    const missingConfiguration = await handler.handleApiRequest(
        context({ Authorization: 'Bearer token' }),
    );
    assert.equal(missingConfiguration.status, 500);
    assert.deepEqual(await missingConfiguration.json(), {
        error: 'Server authentication is not configured.',
    });
    delete globalThis.__handlerEnvironment;
});

test('signed image uploads require access to their target resource', async () => {
    const images = await loadBundle(
        `export { createImageUploadUrl } from './supabase/functions/api/images';`,
    );
    const rows = {
        inventory_types: [{ id: 'type-1' }],
        inventory_requests: [{ id: 'request-1', requester_id: 'owner-1', status: 'draft' }],
        inventory_request_participants: [{ request_id: 'request-1', profile_id: 'participant-1' }],
    };
    const asUser = (profile) => fakeClient({ profiles: [profile] });
    const signedPaths = [];
    const reserved = [];
    const removed = [];
    let reserveError = null;
    let orphans = [];
    const admin = {
        ...fakeClient(rows),
        async rpc(name, args) {
            if (name === 'reserve_image_upload') {
                if (reserveError) return { data: null, error: { message: reserveError } };
                reserved.push(args.p_user_id);
                return { data: null, error: null };
            }
            if (name === 'list_orphan_images') return { data: orphans, error: null };
            throw new Error(`unexpected rpc ${name}`);
        },
        storage: {
            from: () => ({
                async createSignedUploadUrl(path) {
                    signedPaths.push(path);
                    return { data: { token: 'signed-token' }, error: null };
                },
                async remove(names) {
                    removed.push(...names);
                    return { data: null, error: null };
                },
            }),
        },
    };

    await assert.rejects(
        images.createImageUploadUrl(
            asUser({ id: 'unrelated-1', role: 'user' }),
            admin,
            'unrelated-1',
            'photo.png',
            'image/png',
            'inventory_request',
            'request-1',
        ),
        /approver or administrator/,
    );
    assert.equal(signedPaths.length, 0);

    // Not even the requester or a participant of a draft may add its image.
    for (const id of ['owner-1', 'participant-1']) {
        await assert.rejects(
            images.createImageUploadUrl(
                asUser({ id, role: 'user' }),
                admin,
                id,
                'photo.png',
                'image/png',
                'inventory_request',
                'request-1',
            ),
            /approver or administrator/,
        );
    }
    assert.equal(signedPaths.length, 0);

    const approverUpload = await images.createImageUploadUrl(
        asUser({ id: 'approver-1', role: 'approver' }),
        admin,
        'approver-1',
        'photo.png',
        'image/png',
        'inventory_request',
        'request-1',
    );
    assert.equal(approverUpload.token, 'signed-token');
    assert.match(approverUpload.path, /^approver-1\/inventory_request\/request-1\//);

    await assert.rejects(
        images.createImageUploadUrl(
            asUser({ id: 'approver-1', role: 'approver' }),
            admin,
            'approver-1',
            'photo.png',
            'image/png',
            'inventory_type',
            'type-1',
        ),
        /Administrator access/,
    );
    const adminUpload = await images.createImageUploadUrl(
        asUser({ id: 'admin-1', role: 'admin' }),
        admin,
        'admin-1',
        'photo.webp',
        'image/webp',
        'inventory_type',
        'type-1',
    );
    assert.match(adminUpload.path, /^admin-1\/inventory_type\/type-1\//);

    // Only an upload that passed the access checks counts against the cap.
    assert.deepEqual(reserved, ['approver-1', 'admin-1']);

    // Over the cap: no URL is signed.
    reserveError = 'You have uploaded too many photos. Please wait a while and try again.';
    const signedBefore = signedPaths.length;
    await assert.rejects(
        images.createImageUploadUrl(
            asUser({ id: 'admin-1', role: 'admin' }),
            admin,
            'admin-1',
            'photo.webp',
            'image/webp',
            'inventory_type',
            'type-1',
        ),
        /too many photos/,
    );
    assert.equal(signedPaths.length, signedBefore);
    reserveError = null;

    // An upload also removes photos nothing uses, and a failure there never
    // blocks it.
    orphans = ['old/one.png', 'old/two.png'];
    await images.createImageUploadUrl(
        asUser({ id: 'admin-1', role: 'admin' }),
        admin,
        'admin-1',
        'photo.webp',
        'image/webp',
        'inventory_type',
        'type-1',
    );
    assert.deepEqual(removed, ['old/one.png', 'old/two.png']);
    admin.rpc = async (name) =>
        name === 'reserve_image_upload'
            ? { data: null, error: null }
            : { data: null, error: { message: 'boom' } };
    const stillWorks = await images.createImageUploadUrl(
        asUser({ id: 'admin-1', role: 'admin' }),
        admin,
        'admin-1',
        'photo.webp',
        'image/webp',
        'inventory_type',
        'type-1',
    );
    assert.equal(stillWorks.token, 'signed-token');
});

test('restoring a user from the trash keeps an archived or sign-in-blocked member banned', async () => {
    const trash = await loadBundle(
        `export { restoreFromTrash } from './supabase/functions/api/trash';`,
    );
    const client = fakeClient({
        profiles: [{ id: 'admin-1', role: 'admin', email: 'admin@example.org' }],
    });
    const restoreWith = async (profile) => {
        const created = [];
        const admin = {
            ...fakeClient({
                trash: [
                    { id: 'trash-1', kind: 'user', record_id: 'user-9', snapshot: { profile } },
                ],
            }),
            auth: {
                admin: {
                    async createUser(attributes) {
                        created.push(attributes);
                        return { data: { user: { id: attributes.id } }, error: null };
                    },
                    deleteUser: async () => ({ error: null }),
                },
            },
            rpc: async () => ({ data: null, error: null }),
        };
        await trash.restoreFromTrash(client, admin, 'admin-1', 'trash-1');
        return created[0];
    };
    const base = {
        email: 'pat@example.org',
        name: 'Pat',
        sign_in_blocked: false,
        archived_at: null,
    };
    assert.match(
        (await restoreWith({ ...base, archived_at: '2026-01-01' })).ban_duration,
        /^\d+h$/,
    );
    assert.match((await restoreWith({ ...base, sign_in_blocked: true })).ban_duration, /^\d+h$/);
    assert.equal('ban_duration' in (await restoreWith(base)), false);
});

test('viewer comments are rejected before request access checks', async () => {
    const comments = await loadBundle(
        `export { addComment } from './supabase/functions/api/comments';`,
    );
    const viewerClient = fakeClient({ profiles: [{ id: 'viewer-1', role: 'viewer' }] });
    await assert.rejects(
        comments.addComment(viewerClient, {}, 'viewer-1', 'request-1', 'hello'),
        /read-only/,
    );
});

const CLIENT_COMMENT_ID = '3f1c2a9e-7b64-4d0a-9c1e-5a2b8d4e6f70';

// The user-scoped client inserts the comment (RLS applies); `insertError`
// makes that insert fail the way a replayed idempotency key does.
function commentFixture({ insertError = null, existing = [], leadEmail = '', external = [] } = {}) {
    const inserted = [];
    const tables = fakeClient({
        profiles: [
            { id: 'user-1', role: 'user', email: 'one@example.org', name: 'One' },
            { id: 'user-2', role: 'user', email: 'two@example.org', name: 'Two' },
            { id: 'user-3', role: 'user', email: 'three@example.org', name: 'Three' },
        ],
        comments: existing,
    });
    const client = {
        from(table) {
            if (table !== 'comments') return tables.from(table);
            return {
                insert(row) {
                    inserted.push(row);
                    return {
                        select: () => ({
                            single: async () =>
                                insertError
                                    ? { data: null, error: insertError }
                                    : {
                                          data: {
                                              id: crypto.randomUUID(),
                                              ...row,
                                              created_at: 'now',
                                          },
                                          error: null,
                                      },
                        }),
                    };
                },
                select: () => tables.from('comments').select('*'),
            };
        },
    };
    const admin = fakeClient({
        inventory_requests: [{ id: 'request-1', requester_id: 'user-1', lead_email: leadEmail }],
        inventory_request_participants: external.map((external_email) => ({
            request_id: 'request-1',
            profile_id: null,
            external_email,
        })),
        program_requests: [],
        program_request_participants: [],
    });
    return { client, admin, inserted };
}

async function loadComments() {
    return loadBundle(`export { addComment } from './supabase/functions/api/comments';`);
}

test('a comment keeps the client uuid as its idempotency key, never as its id', async () => {
    const comments = await loadComments();
    const chosen = commentFixture();
    const comment = await comments.addComment(
        chosen.client,
        chosen.admin,
        'user-1',
        'request-1',
        ' hello ',
        CLIENT_COMMENT_ID.toUpperCase(),
    );
    assert.equal(chosen.inserted[0].idempotency_key, CLIENT_COMMENT_ID);
    assert.ok(!('id' in chosen.inserted[0]), 'the database generates the comment id');
    assert.equal(chosen.inserted[0].author_id, 'user-1');
    assert.equal(chosen.inserted[0].message, 'hello');
    assert.notEqual(comment.Id, CLIENT_COMMENT_ID);

    const unusable = commentFixture();
    for (const clientKey of ['not-a-uuid', '', undefined]) {
        await comments.addComment(
            unusable.client,
            unusable.admin,
            'user-1',
            'request-1',
            'hello',
            clientKey,
        );
    }
    assert.equal(unusable.inserted.length, 3);
    for (const row of unusable.inserted) assert.ok(!('idempotency_key' in row));
});

test('replaying a comment submit returns the existing comment for its author only', async () => {
    const comments = await loadComments();
    const existing = [
        {
            id: 'comment-1',
            inventory_request_id: 'request-1',
            author_id: 'user-1',
            idempotency_key: CLIENT_COMMENT_ID,
            message: 'hello',
            created_at: 'earlier',
        },
    ];
    const replay = commentFixture({
        insertError: { code: '23505', message: 'duplicate' },
        existing,
    });
    const comment = await comments.addComment(
        replay.client,
        replay.admin,
        'user-1',
        'request-1',
        'hello',
        CLIENT_COMMENT_ID,
    );
    assert.equal(comment.Id, 'comment-1');
    assert.equal(comment.Timestamp, 'earlier', 'the first comment is returned, not a new one');

    // The key is looked up for the caller only, so another user's comment is
    // never handed back through a key they happen to send.
    const foreign = commentFixture({
        insertError: { code: '23505', message: 'duplicate' },
        existing,
    });
    foreign.admin = fakeClient({
        inventory_requests: [{ id: 'request-1', requester_id: 'user-2' }],
        inventory_request_participants: [],
    });
    const outcome = await comments
        .addComment(foreign.client, foreign.admin, 'user-2', 'request-1', 'hi', CLIENT_COMMENT_ID)
        .catch((error) => error);
    assert.ok(outcome instanceof Error, "another user's comment is not returned");

    // Any other insert failure is reported, not mistaken for a replay.
    const failing = commentFixture({ insertError: { code: '42501', message: 'denied by policy' } });
    await assert.rejects(
        comments.addComment(failing.client, failing.admin, 'user-1', 'request-1', 'hi'),
        /denied by policy/,
    );
});

test('the request lead and participants listed by email count as parties, a stranger does not', async () => {
    const comments = await loadComments();
    // user-3 is neither the requester nor a participant with an account: only
    // the email on their profile can make them a party.
    for (const fixture of [
        commentFixture({ leadEmail: 'Three@Example.org' }),
        commentFixture({ external: ['three@example.org'] }),
    ]) {
        const comment = await comments.addComment(
            fixture.client,
            fixture.admin,
            'user-3',
            'request-1',
            'Looks good to me',
        );
        assert.equal(fixture.inserted[0].author_id, 'user-3');
        assert.equal(comment.Message, 'Looks good to me');
    }

    const stranger = commentFixture({ leadEmail: 'someone.else@example.org' });
    await assert.rejects(
        comments.addComment(stranger.client, stranger.admin, 'user-3', 'request-1', 'hi'),
        /do not have access/,
    );
    assert.equal(stranger.inserted.length, 0);
});

test('a comment is refused when both kinds of request hold its request id', async () => {
    const comments = await loadComments();
    // user-1's own inventory request took the id of user-2's program request.
    const fixture = commentFixture();
    fixture.admin = fakeClient({
        inventory_requests: [{ id: 'request-1', requester_id: 'user-1', lead_email: '' }],
        inventory_request_participants: [],
        program_requests: [{ id: 'request-1', requester_id: 'user-2', lead_email: '' }],
        program_request_participants: [],
    });
    for (const userId of ['user-1', 'user-2']) {
        await assert.rejects(
            comments.addComment(fixture.client, fixture.admin, userId, 'request-1', 'hi'),
            /used by two requests/,
        );
    }
    assert.equal(fixture.inserted.length, 0);
});

test('security migration closes the direct database authorization gaps', async () => {
    const sql = await readFile(
        new URL('supabase/migrations/20261001000000_security_authorization_hardening.sql', rootUrl),
        'utf8',
    );
    assert.match(sql, /current_user = 'authenticated'/);
    assert.match(sql, /new\.role is distinct from old\.role/);
    assert.match(sql, /new\.email is distinct from old\.email/);
    assert.match(sql, /create policy "admins manage allowed email domains"[\s\S]*is_admin\(\)/);
    assert.match(sql, /create policy "request participants insert comments"/);
    assert.match(sql, /author_name is null/);
});

test('viewer comments remain blocked through the direct Data API', async () => {
    const sql = await readFile(
        new URL('supabase/migrations/20261003010000_viewer_comments_read_only.sql', rootUrl),
        'utf8',
    );
    assert.match(sql, /current_role\(\) <> 'viewer'/);
    assert.match(sql, /author_id = auth\.uid\(\)/);
});

test('upload and transition migration enforces storage limits and service-only transactions', async () => {
    const sql = await readFile(
        new URL(
            'supabase/migrations/20261001130000_secure_uploads_and_request_actions.sql',
            rootUrl,
        ),
        'utf8',
    );
    assert.match(sql, /file_size_limit = 51200/);
    assert.match(sql, /image\/avif[\s\S]*image\/jpeg[\s\S]*image\/png[\s\S]*image\/webp/);
    assert.match(sql, /perform_inventory_request_action_tx[\s\S]*for update/);
    assert.match(sql, /perform_program_request_action_tx[\s\S]*for update/);
    assert.match(
        sql,
        /revoke all on function public\.perform_inventory_request_action_tx[\s\S]*from public, anon, authenticated/,
    );
    assert.match(
        sql,
        /revoke all on function public\.perform_program_request_action_tx[\s\S]*from public, anon, authenticated/,
    );
});

test('comments stored through the Data API have a length limit', async () => {
    const sql = await readFile(
        new URL('supabase/migrations/20261125000000_comment_length_limit.sql', rootUrl),
        'utf8',
    );
    assert.match(sql, /add constraint comments_message_length check \(length\(message\) <= 5000\)/);
});

test('the roster is readable by staff roles only through the Data API', async () => {
    const sql = await readFile(
        new URL('supabase/migrations/20261125010000_roster_staff_only.sql', rootUrl),
        'utf8',
    );
    assert.match(sql, /drop policy if exists "authenticated users read rosters"/);
    assert.match(sql, /create policy "staff read rosters"[\s\S]*current_role\(\) <> 'user'/);
});

test('browser sign-in uses the PKCE flow so no token travels in the redirect URL', async () => {
    const source = await readFile(new URL('frontend/src/supabase.ts', rootUrl), 'utf8');
    assert.match(source, /auth:\s*\{\s*flowType:\s*'pkce'\s*\}/);
});

test('the Content-Security-Policy allows exactly the inline theme script in shell.html', async () => {
    const { createHash } = await import('node:crypto');
    const html = await readFile(new URL('frontend/shell.html', rootUrl), 'utf8');
    const inlineScripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(inlineScripts.length, 1, 'shell.html should keep a single inline script');
    const hash = `sha256-${createHash('sha256').update(inlineScripts[0][1]).digest('base64')}`;
    const config = JSON.parse(await readFile(new URL('vercel.json', rootUrl), 'utf8'));
    const policy = config.headers
        .flatMap((entry) => entry.headers)
        .find((header) => header.key === 'Content-Security-Policy').value;
    assert.ok(policy.includes(`'${hash}'`), 'update the script hash in vercel.json');
    assert.match(policy, /default-src 'self'/);
    assert.match(policy, /object-src 'none'/);
    assert.match(policy, /frame-ancestors 'none'/);
    assert.doesNotMatch(policy, /script-src[^;]*'unsafe-inline'/);
    assert.doesNotMatch(policy, /script-src[^;]*'unsafe-eval'/);
});

test('the deployed page narrows network and image requests to its own Supabase host', async () => {
    const { supabaseCspMeta } = await import(new URL('build-tools/shell.mjs', rootUrl).href);
    const meta = supabaseCspMeta('https://abcdefghijklmnopqrst.supabase.co/');
    assert.match(meta, /^<meta http-equiv="Content-Security-Policy" content="[^"]+" \/>$/);
    assert.match(meta, /connect-src 'self' https:\/\/abcdefghijklmnopqrst\.supabase\.co;/);
    assert.match(meta, /img-src 'self' data: blob: https:\/\/abcdefghijklmnopqrst\.supabase\.co"/);
    assert.doesNotMatch(meta, /\*/);
    assert.equal(supabaseCspMeta(''), '', 'no URL leaves only the header policy');
    assert.throws(() => supabaseCspMeta('http://abc.supabase.co'), /https/);
    const build = await readFile(new URL('build-tools/vercel.mjs', rootUrl), 'utf8');
    assert.match(build, /supabaseCspMeta\(supabaseUrl\)/, 'the Vercel build adds the policy');
});

test('only an approver or admin can set a request image by saving it', async () => {
    const api = await loadBundle(
        `export { createInventoryRequest, updateInventoryRequest } from './supabase/functions/api/inventory';`,
    );
    const me = { id: 'owner-1', role: 'user', email: 'owner@example.test' };
    const tables = {
        profiles: [me],
        inventory_requests: [
            { id: 'request-1', requester_id: 'owner-1', status: 'draft', image_path: 'a/old.webp' },
        ],
        inventory_request_participants: [],
        inventory_request_items: [],
    };
    const client = fakeClient(tables);
    const refused = /approver or administrator can change a request image/;

    await assert.rejects(
        api.createInventoryRequest(client, client, me.id, {
            name: 'Shoot',
            startDate: '2030-01-01',
            endDate: '2030-01-02',
            imageId: 'a/new.webp',
        }),
        refused,
    );
    // A new image and removing the current one are both changes.
    for (const imageId of ['a/new.webp', '']) {
        await assert.rejects(
            api.updateInventoryRequest(client, client, me.id, 'request-1', { imageId }),
            refused,
        );
    }
    // Sending back the image it already has is not one: the save goes on to the
    // next check.
    await assert.rejects(
        api.updateInventoryRequest(client, client, me.id, 'request-1', {
            imageId: 'a/old.webp',
        }),
        /Name is required/,
    );
});
