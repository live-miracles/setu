import { activeInventory, archivedInventory, inArchiveView, withoutArchived } from './archive';

function assert(condition: boolean, message: string): void {
    if (!condition) throw new Error(message);
}

export function runArchiveAssertions(): void {
    const users = [{ Email: 'a', Archived: false }, { Email: 'b', Archived: true }, { Email: 'c' }];
    assert(
        withoutArchived(users)
            .map((user) => user.Email)
            .join() === 'a,c',
        'archived rows leave a picker',
    );
    assert(
        withoutArchived(users, (user) => user.Email === 'b').length === 3,
        'an archived value that is already chosen stays in the picker',
    );

    const label = (Id: string, Archived: boolean) =>
        ({
            Id,
            Archived,
            DisplayId: 1,
            InventoryTypeId: 't',
            Name: Id,
            Location: '',
            LocationId: '',
        }) as InventoryLabel;
    const type = (Id: string, Archived: boolean, labels: InventoryLabel[]) =>
        ({ Id, Archived, labels }) as unknown as InventoryTypeDTO;
    const active = activeInventory([
        type('kept', false, [label('l1', false), label('l2', true)]),
        type('retired', true, [label('l3', false)]),
    ]);
    assert(active.length === 1 && active[0].Id === 'kept', 'archived types are left out');
    assert(
        active[0].labels.map((entry) => entry.Id).join() === 'l1',
        'archived labels are left out of the types that remain',
    );

    const archived = archivedInventory([
        type('kept', false, [label('l1', false), label('l2', true)]),
        type('retired', true, [label('l3', false)]),
        type('clean', false, [label('l4', false)]),
    ]);
    assert(
        archived.flatMap((entry) => entry.labels.map((item) => item.Id)).join() === 'l2,l3',
        'the archived view lists archived labels and the labels of archived types',
    );

    assert(inArchiveView({ Archived: false }, 'active'), 'active view shows active rows');
    assert(!inArchiveView({ Archived: true }, 'active'), 'active view hides archived rows');
    assert(inArchiveView({ Archived: true }, 'archived'), 'archived view shows archived rows');
    assert(!inArchiveView({}, 'archived'), 'archived view hides active rows');
}
