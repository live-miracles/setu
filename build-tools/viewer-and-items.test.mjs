import assert from 'node:assert/strict';
import test from 'node:test';
import { loadBundle } from './test-support.mjs';

const api = await loadBundle(`
            export { createInventoryRequest, updateInventoryRequest, updateInventoryRequestParticipants,
                performInventoryRequestAction, deleteInventoryRequest, validateInventoryItems }
                from './supabase/functions/api/inventory';
            export { createProgramRequest, updateProgramRequest, updateProgramRequestParticipants,
                performProgramRequestAction, deleteProgramRequest, validateProgramSessions }
                from './supabase/functions/api/programs';
            export { createImageUploadUrl } from './supabase/functions/api/images';
            export { updateOwnProfile, ApiError } from './supabase/functions/api/core';
            export { refuseNewlyArchived } from './supabase/functions/api/requests';
        `);

const clientFor = (role) => ({
    from: () => ({
        select: () => ({
            eq: () => ({
                single: async () => ({ data: { id: 'user-1', role }, error: null }),
            }),
        }),
    }),
});
const untouchedAdmin = new Proxy(
    {},
    {
        get() {
            throw new Error('a viewer write must be refused before any database access');
        },
    },
);

test('viewers cannot create, edit, transition, delete or upload for requests', async () => {
    const viewer = clientFor('viewer');
    const calls = [
        () => api.createInventoryRequest(viewer, untouchedAdmin, 'user-1', {}),
        () => api.updateInventoryRequest(viewer, untouchedAdmin, 'user-1', 'r1', {}),
        () => api.updateInventoryRequestParticipants(viewer, untouchedAdmin, 'user-1', 'r1', {}),
        () =>
            api.performInventoryRequestAction(viewer, untouchedAdmin, 'user-1', 'r1', 'submit', ''),
        () => api.deleteInventoryRequest(viewer, untouchedAdmin, 'user-1', 'r1'),
        () => api.createProgramRequest(viewer, untouchedAdmin, 'user-1', {}),
        () => api.updateProgramRequest(viewer, untouchedAdmin, 'user-1', 'r1', {}),
        () => api.updateProgramRequestParticipants(viewer, untouchedAdmin, 'user-1', 'r1', {}),
        () => api.performProgramRequestAction(viewer, untouchedAdmin, 'user-1', 'r1', 'submit', ''),
        () => api.deleteProgramRequest(viewer, untouchedAdmin, 'user-1', 'r1'),
        () =>
            api.createImageUploadUrl(
                viewer,
                untouchedAdmin,
                'user-1',
                'a.jpg',
                'image/jpeg',
                'inventory_request',
                'r1',
            ),
    ];
    for (const call of calls) {
        await assert.rejects(
            call(),
            (error) => error instanceof api.ApiError && error.status === 403,
            'a refused write is a 403, not a 400',
        );
        await assert.rejects(call(), /read-only/);
    }
});

test('other roles still pass the viewer gate', async () => {
    // A plain user gets past the gate and only fails later on missing data.
    await assert.rejects(
        api.createInventoryRequest(clientFor('user'), untouchedAdmin, 'user-1', { name: 'x' }),
        /must be refused before any database access/,
    );
});

function typeAdmin(types) {
    return {
        from(table) {
            assert.equal(table, 'inventory_types');
            return {
                select: () => ({
                    eq: (_column, id) => ({
                        maybeSingle: async () => ({ data: types[id] || null, error: null }),
                    }),
                }),
            };
        },
    };
}

test('inventory lines need whole positive quantities and requestable types', async () => {
    const admin = typeAdmin({
        open: { id: 'open', requestable: true },
        locked: { id: 'locked', requestable: false },
    });
    const line = (inventoryTypeId, quantity) => ({ inventoryTypeId, quantity });
    for (const quantity of [0, -1, 1.5, 'abc', 100001]) {
        await assert.rejects(
            api.validateInventoryItems(admin, [line('open', quantity)]),
            /whole number/,
            String(quantity),
        );
    }
    const ok = await api.validateInventoryItems(admin, [line('open', 3)]);
    assert.equal(ok[0].quantity, 3);

    await assert.rejects(
        api.validateInventoryItems(admin, [line('locked', 1)]),
        /cannot be requested/,
    );
    await api.validateInventoryItems(admin, [line('locked', 1)], { allowNonRequestable: true });
    await api.validateInventoryItems(admin, [line('locked', 1)], {
        existingTypeIds: new Set(['locked']),
    });
    await assert.rejects(
        api.validateInventoryItems(
            admin,
            Array.from({ length: 101 }, () => line('open', 1)),
        ),
        /at most 100/,
    );
    await assert.rejects(api.validateInventoryItems(admin, {}), /must be a list/);
    await assert.rejects(
        api.validateInventoryItems(admin, [
            { inventoryTypeId: 'open', quantity: 1, labelIds: Array(101).fill('label') },
        ]),
        /at most 100 labels/,
    );
});

test('archived types and labels cannot be added, but stay on a request that has them', async () => {
    const labels = {
        'l-live': { id: 'l-live', inventory_type_id: 'cam', archived_at: null },
        'l-gone': { id: 'l-gone', inventory_type_id: 'cam', archived_at: '2026-11-01' },
    };
    const admin = {
        from(table) {
            if (table === 'inventory_types') {
                return typeAdmin({
                    cam: { id: 'cam', requestable: true, archived_at: null },
                    old: { id: 'old', requestable: true, archived_at: '2026-11-01' },
                }).from(table);
            }
            return {
                select: () => ({
                    in: async (_column, ids) => ({
                        data: ids.map((labelId) => labels[labelId]).filter(Boolean),
                        error: null,
                    }),
                }),
            };
        },
    };
    const line = (inventoryTypeId, labelIds = []) => ({ inventoryTypeId, quantity: 1, labelIds });

    await assert.rejects(
        api.validateInventoryItems(admin, [line('old')], { allowNonRequestable: true }),
        /archived/,
        'not even an approver adds an archived type',
    );
    await api.validateInventoryItems(admin, [line('old')], { existingTypeIds: new Set(['old']) });

    await api.validateInventoryItems(admin, [line('cam', ['l-live'])]);
    await assert.rejects(
        api.validateInventoryItems(admin, [line('cam', ['l-gone'])]),
        /archived label/,
    );
    await api.validateInventoryItems(admin, [line('cam', ['l-gone'])], {
        existingLabelIds: new Set(['l-gone']),
    });
});

test('an archived department or option cannot be newly chosen, but stays where it is', () => {
    const archivedDept = { id: 'd-1', archived_at: '2026-11-01' };
    assert.throws(() => api.refuseNewlyArchived(archivedDept, 'department'), /archived/);
    assert.throws(() => api.refuseNewlyArchived(archivedDept, 'department', 'd-2'), /archived/);
    api.refuseNewlyArchived(archivedDept, 'department', 'd-1');
    api.refuseNewlyArchived({ id: 'd-3', archived_at: null }, 'department');
    api.refuseNewlyArchived({ name: 'Tamil', archived_at: 'x' }, 'language', 'Tamil');
    assert.throws(
        () => api.refuseNewlyArchived({ name: 'Tamil', archived_at: 'x' }, 'language'),
        /This language is archived/,
    );
});

test('program sessions are a bounded list', () => {
    assert.throws(() => api.validateProgramSessions({}), /must be a list/);
    assert.throws(
        () =>
            api.validateProgramSessions(
                Array.from({ length: 101 }, () => ({})),
                false,
            ),
        /at most 100 sessions/,
    );
});

test('profile fields are length bounded', async () => {
    await assert.rejects(
        api.updateOwnProfile(clientFor('user'), {}, 'user-1', { name: 'x'.repeat(201) }),
        /at most 200/,
    );
    await assert.rejects(
        api.updateOwnProfile(clientFor('user'), {}, 'user-1', { phone: '1'.repeat(51) }),
        /at most 50/,
    );
});
