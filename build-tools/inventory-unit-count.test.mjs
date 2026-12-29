import assert from 'node:assert/strict';
import test from 'node:test';
import { fakeClient, loadBundle } from './test-support.mjs';

const api = await loadBundle(
    `export { createInventoryLabel } from './supabase/functions/api/settings.ts';`,
);

// Creates a unit on a type with `total` pieces that then has `units` units in
// use (plus one archived), and returns what was written to the type's total.
async function totalAfterNewUnit(total, units) {
    const types = [{ id: 't1', total_quantity: total }];
    const labels = [
        ...Array.from({ length: units }, (_, i) => ({ id: `l${i}`, inventory_type_id: 't1' })),
        { id: 'old', inventory_type_id: 't1', archived_at: '2026-01-01T00:00:00Z' },
    ];
    const reads = fakeClient({ inventory_types: types, inventory_type_labels: labels });
    const admin = {
        from(table) {
            const query = reads.from(table);
            query.insert = (payload) => ({
                select: () => ({
                    single: async () => ({
                        data: { id: 'new', display_id: 1, ...payload },
                        error: null,
                    }),
                }),
            });
            // The real client compares in SQL, where an unset total never matches.
            query.update = (payload) => ({
                eq: (_column, id) => ({
                    lt: async (column, value) => {
                        const row = types.find((type) => type.id === id);
                        if (row[column] !== null && row[column] < value)
                            Object.assign(row, payload);
                        return { error: null };
                    },
                }),
            });
            return query;
        },
    };
    const client = fakeClient({ profiles: [{ id: 'admin-1', role: 'admin' }] });
    await api.createInventoryLabel(client, admin, 'admin-1', {
        inventoryTypeId: 't1',
        name: 'CAM-1',
        locationId: '',
    });
    return types[0].total_quantity;
}

test('a new unit raises the total quantity only when units outnumber it', async () => {
    assert.equal(await totalAfterNewUnit(2, 3), 3);
    assert.equal(await totalAfterNewUnit(5, 3), 5);
    assert.equal(await totalAfterNewUnit(3, 3), 3);
});

test('a type with no total quantity keeps none', async () => {
    assert.equal(await totalAfterNewUnit(null, 3), null);
});
