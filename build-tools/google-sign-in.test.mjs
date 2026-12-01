import assert from 'node:assert/strict';
import test from 'node:test';
import { loadBundle } from './test-support.mjs';

const google = (identity_data) => ({ provider: 'google', identity_data });

test('verifiedGoogleEmail is the email Google verified, lowercase', async () => {
    const { verifiedGoogleEmail } = await loadBundle(
        `export { verifiedGoogleEmail } from './supabase/functions/_shared/identity.ts';`,
    );
    assert.equal(
        verifiedGoogleEmail({
            identities: [google({ email: ' Ann@Example.org ', email_verified: true })],
        }),
        'ann@example.org',
    );
    // The account's own email was changed to another address; the Google sign-in says who it is.
    assert.equal(
        verifiedGoogleEmail({
            email: 'other@elsewhere.example',
            identities: [google({ email: 'ann@example.org', email_verified: true })],
        }),
        'ann@example.org',
    );
});

test('verifiedGoogleEmail refuses anything but a verified Google sign-in', async () => {
    const { verifiedGoogleEmail } = await loadBundle(
        `export { verifiedGoogleEmail } from './supabase/functions/_shared/identity.ts';`,
    );
    assert.equal(verifiedGoogleEmail(null), '');
    assert.equal(verifiedGoogleEmail({}), '');
    assert.equal(verifiedGoogleEmail({ identities: null }), '');
    assert.equal(
        verifiedGoogleEmail({
            email: 'owner@example.org',
            email_confirmed_at: '2026-12-01T00:00:00Z',
            identities: [
                {
                    provider: 'email',
                    identity_data: { email: 'owner@example.org', email_verified: true },
                },
            ],
        }),
        '',
    );
    assert.equal(verifiedGoogleEmail({ identities: [google({ email: 'ann@example.org' })] }), '');
    assert.equal(
        verifiedGoogleEmail({
            identities: [google({ email: 'ann@example.org', email_verified: 'true' })],
        }),
        '',
    );
    assert.equal(verifiedGoogleEmail({ identities: [google({ email_verified: true })] }), '');
    assert.equal(verifiedGoogleEmail({ identities: [{ provider: 'google' }] }), '');
});

// Runs the real handler with a stand-in for Supabase. The user client returns `user`; the service
// client records the address the domain allowlist was asked about.
async function callApi(user) {
    const asked = [];
    globalThis.__googleSignIn = {
        user,
        asked,
        env: {
            SETU_APP_ORIGIN: 'https://app.example.test',
            SUPABASE_URL: 'https://project.example.test',
            SUPABASE_PUBLISHABLE_KEY: 'publishable-key',
            SUPABASE_SERVICE_ROLE_KEY: 'service-key',
        },
    };
    const handler = await loadBundle(
        `export { handleApiRequest } from './supabase/functions/api/handler.ts';`,
        {
            banner: `globalThis.Deno = { env: { get: (name) => globalThis.__googleSignIn.env[name] || '' } };`,
            stubs: {
                'npm:@supabase/supabase-js@2': `
                    export function createClient(url, key, options) {
                        const state = globalThis.__googleSignIn;
                        if (!options?.global) {
                            return {
                                rpc: async (name, args) => {
                                    state.asked.push(args.candidate_email);
                                    return { data: true, error: null };
                                },
                                from: () => {
                                    const query = {
                                        select: () => query,
                                        eq: () => query,
                                        maybeSingle: async () => ({ data: { archived_at: null }, error: null }),
                                    };
                                    return query;
                                },
                            };
                        }
                        return { auth: { getUser: async () => ({ data: { user: state.user } }) } };
                    }`,
            },
        },
    );
    try {
        const response = await handler.handleApiRequest({
            req: {
                raw: new Request('https://api.example.test/functions/v1/api/noSuchOperation', {
                    method: 'POST',
                    headers: { Authorization: 'Bearer token' },
                    body: '{}',
                }),
            },
        });
        return { status: response.status, asked };
    } finally {
        delete globalThis.__googleSignIn;
    }
}

test('the API checks the domain allowlist against the email Google verified', async () => {
    const { status, asked } = await callApi({
        id: 'user-1',
        email: 'changed@elsewhere.example',
        identities: [google({ email: 'Ann@Org.example', email_verified: true })],
    });
    // The request got past authentication (the operation does not exist) ...
    assert.equal(status, 404);
    // ... and the allowlist was asked about Google's address, not the account's.
    assert.deepEqual(asked, ['ann@org.example']);
});

test('the API refuses a caller with no verified Google sign-in', async () => {
    for (const user of [
        { id: 'user-1', email: 'ann@org.example', identities: [] },
        {
            id: 'user-1',
            email: 'ann@org.example',
            identities: [
                {
                    provider: 'email',
                    identity_data: { email: 'ann@org.example', email_verified: true },
                },
            ],
        },
        {
            id: 'user-1',
            email: 'ann@org.example',
            identities: [google({ email: 'ann@org.example', email_verified: false })],
        },
    ]) {
        const { status, asked } = await callApi(user);
        assert.equal(status, 401);
        assert.deepEqual(asked, []);
    }
});
