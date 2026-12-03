import {
    addScannedInventoryItem,
    addScannedInventoryItemForIssue,
    compareGroupKeys,
    findInventoryTypeByQrValue,
    groupInventoryLabels,
    groupInventoryTypes,
    inventoryItemHasLabel,
    inventoryLabelDisplayName,
    inventoryLabelLocationKey,
    inventoryQrValue,
    inventoryTypeQrLabel,
    inventoryUnitCountText,
    parseInventoryQrValue,
    sortInventoryLabels,
    sortInventoryLabelsByLocation,
} from './inventory-qr';

function assert(condition: boolean, message: string): void {
    if (!condition) throw new Error(message);
}

const types = [
    {
        Id: 'inventory-type-uuid-1',
        DisplayId: 34,
        Name: 'Camera body',
        Description: '',
        Requestable: true,
        ImageId: '',
        TotalQuantity: 4,
        availableQuantity: 2,
        labels: [
            {
                Id: 'label-1',
                DisplayId: 12,
                InventoryTypeId: 'inventory-type-uuid-1',
                Name: 'CAM-001',
            },
        ],
    },
    {
        Id: 'inventory-type-uuid-2',
        DisplayId: 35,
        Name: 'Tripod / stand',
        Description: '',
        Requestable: true,
        ImageId: '',
        TotalQuantity: 4,
        availableQuantity: 4,
        labels: [],
    },
] as InventoryTypeDTO[];

const items = [
    {
        InventoryTypeId: 'inventory-type-uuid-1',
        Quantity: 2,
        Condition: 'returned',
        itemName: 'Camera body',
    },
    { InventoryTypeId: 'other-type', Quantity: 1, Condition: '', itemName: 'Other' },
] as InventoryItemDTO[];

export function runInventoryQrAssertions(): void {
    assert(
        findInventoryTypeByQrValue(types, ' inventory-type-uuid-1 ')?.Id ===
            'inventory-type-uuid-1',
        'scanner should trim and match the exact inventory type UUID',
    );
    assert(
        findInventoryTypeByQrValue(types, 'INVENTORY-TYPE-UUID-1') === null,
        'scanner should not perform case-insensitive matching',
    );
    assert(
        findInventoryTypeByQrValue(types, 'unknown-type') === null,
        'scanner should reject unknown inventory type UUIDs',
    );
    assert(
        parseInventoryQrValue(types, 'inventory-type-uuid-1:label-1')?.labelId === 'label-1',
        'scanner should parse a labeled inventory QR value',
    );
    assert(
        parseInventoryQrValue(types, '34')?.type.Id === 'inventory-type-uuid-1',
        'scanner should parse a compact unlabeled inventory QR value',
    );
    assert(
        parseInventoryQrValue(types, '34-12')?.labelId === 'label-1',
        'scanner should parse a compact labeled inventory QR value',
    );
    assert(
        parseInventoryQrValue(types, '034-012')?.labelId === 'label-1',
        'scanner should accept zero-padded manual entry numbers',
    );
    assert(
        inventoryQrValue(types[0]) === '34' &&
            inventoryQrValue(types[0], types[0].labels[0]) === '34-12',
        'QR generation should use compact inventory and label numbers',
    );
    assert(
        parseInventoryQrValue(types, 'inventory-type-uuid-1:unknown-label') === null,
        'scanner should reject a label that is not configured for the type',
    );

    const incremented = addScannedInventoryItem(items, 'inventory-type-uuid-1');
    assert(incremented[0].Quantity === 3, 'scanning an existing type should increment quantity');
    assert(incremented[0].Condition === 'returned', 'incrementing should preserve item condition');
    assert(incremented[1].Quantity === 1, 'incrementing should preserve other items');

    const added = addScannedInventoryItem(items, 'inventory-type-uuid-2');
    assert(added.length === 3, 'scanning a new type should add one item');
    assert(
        added[2].InventoryTypeId === 'inventory-type-uuid-2' &&
            added[2].Quantity === 1 &&
            added[2].Condition === '',
        'new scanned item should start at quantity one with no condition',
    );
    const labeled = addScannedInventoryItem(items, 'inventory-type-uuid-1', 'label-1');
    assert(
        labeled[0].Quantity === 3 && inventoryItemHasLabel(labeled[0], 'label-1'),
        'request scanning should increment quantity and attach a new label',
    );
    const issued = addScannedInventoryItemForIssue(items, 'inventory-type-uuid-1', 'label-1');
    assert(
        issued[0].Quantity === 2 && inventoryItemHasLabel(issued[0], 'label-1'),
        'issue scanning should attach a label without incrementing an existing quantity',
    );
    assert(
        inventoryTypeQrLabel('A very long inventory type name that will not fit') ===
            'A very long inventory type name…',
        'QR label should use an ellipsis when the name is too long',
    );

    const sortedNames = sortInventoryLabels(
        ['Cable 10', 'cable 5', 'Cable 2', 'Adapter'].map((Name, index) => ({
            Id: String(index),
            DisplayId: index,
            InventoryTypeId: 'inventory-type-uuid-1',
            Name,
            Location: '',
            LocationId: '',
        })),
    ).map((label) => label.Name);
    assert(
        sortedNames.join(',') === 'Adapter,Cable 2,cable 5,Cable 10',
        'labels should sort alphabetically with numbers compared numerically',
    );

    const unnamed = (Name: string, DisplayId: number) => ({
        Id: String(DisplayId),
        DisplayId,
        InventoryTypeId: 'inventory-type-uuid-1',
        Name,
        Location: '',
        LocationId: '',
    });
    assert(
        inventoryLabelDisplayName(unnamed('  ', 12)) === '#12' &&
            inventoryLabelDisplayName(unnamed('CAM-1', 12)) === 'CAM-1',
        'an unnamed label is shown by its item number',
    );
    assert(
        sortInventoryLabels([unnamed('Cable', 3), unnamed('', 20), unnamed('', 4)])
            .map(inventoryLabelDisplayName)
            .join(',') === '#4,#20,Cable',
        'unnamed labels sort by item number',
    );
    const located = (Name: string, DisplayId: number, Location: string) => ({
        ...unnamed(Name, DisplayId),
        Location,
    });
    assert(
        sortInventoryLabelsByLocation({
            Location: 'Studio 5',
            labels: [
                located('B', 1, 'Studio 10'),
                located('Z', 2, ''),
                located('A', 3, 'Studio 2'),
                located('C', 4, 'Studio 10'),
                located('A', 5, 'Studio 10'),
                located('X', 6, ''),
                { ...located('Y', 7, ''), Location: '' },
            ],
        } as InventoryTypeDTO)
            .map((label) => label.Name)
            .join(',') === 'A,X,Y,Z,A,B,C',
        'labels sort by location (their own, else the type’s), then by name',
    );
    assert(
        sortInventoryLabelsByLocation({
            Location: '',
            labels: [located('B', 1, ''), located('A', 2, 'Studio 2'), located('A', 3, '')],
        } as InventoryTypeDTO)
            .map((label) => label.DisplayId)
            .join(',') === '2,3,1',
        'labels with no location at all come last',
    );

    const groupable = [
        { Id: '1', Brand: 'Sony', Name: 'Camera', Location: 'Studio 10' },
        { Id: '2', Brand: 'Canon', Name: 'Lens', Location: ' Studio 2 ' },
        { Id: '3', Brand: '', Name: 'Cable', Location: '' },
        { Id: '4', Brand: 'Sony', Name: 'Battery', Location: 'Studio 2' },
    ];
    const byBrand = groupInventoryTypes(groupable, 'brand');
    assert(
        byBrand.map((group) => group.title).join(',') === 'Canon,Sony,No brand',
        'brand groups should sort alphabetically with a trailing group for no brand',
    );
    assert(
        byBrand[1].rows.map((row) => row.Id).join(',') === '4,1',
        'types inside a brand group should sort by display name',
    );
    const byLocation = groupInventoryTypes(groupable, 'location');
    assert(
        byLocation.map((group) => group.title).join(',') === 'Studio 2,Studio 10,No location',
        'location groups should compare numbers numerically and trim whitespace',
    );
    assert(
        byLocation[0].rows.map((row) => row.Id).join(',') === '2,4',
        'types inside a location group should sort by display name',
    );

    assert(
        groupInventoryTypes(
            [
                {
                    Id: 'cam',
                    Name: 'Camera',
                    Location: 'Studio 1',
                    labels: [{ Location: 'Studio 2' }, { Location: 'Studio 3' }],
                },
            ],
            'location',
        ).length === 1,
        'a type should appear once in the location view, under its own location',
    );
    assert(
        inventoryLabelLocationKey({ Location: ' Studio 1 ' }, { Location: ' Studio 2 ' }) ===
            'Studio 2' &&
            inventoryLabelLocationKey({ Location: ' Studio 1 ' }, { Location: '' }) ===
                'Studio 1' &&
            inventoryLabelLocationKey({}, {}) === '',
        'a label should sit in its own location, else its type location, trimmed',
    );
    assert(
        ['', 'Studio 10', 'Studio 2'].sort(compareGroupKeys).join(',') === 'Studio 2,Studio 10,',
        'group keys should compare numbers numerically with the empty key last',
    );
    const bySerial = groupInventoryTypes(
        [
            { Id: 'b', DisplayId: 10, Brand: 'Sony', Name: 'B' },
            { Id: 'a', DisplayId: 2, Brand: 'Zeiss', Name: 'A' },
            { Id: 'c', DisplayId: 1, Brand: '', Name: 'C' },
        ],
        'serial',
    );
    assert(
        bySerial.length === 1 && bySerial[0].rows.map((row) => row.Id).join(',') === 'c,a,b',
        'serial grouping should list every type once in QR number order',
    );

    const label = (id: string, name: string, location = '') =>
        ({ Id: id, DisplayId: 1, InventoryTypeId: '', Name: name, Location: location }) as never;
    const labelled = [
        {
            Id: 'cam',
            Brand: 'Canon',
            Name: 'Camera',
            Location: 'Studio 10',
            labels: [label('c2', 'Cam 2'), label('c1', 'Cam 1', 'Studio 2')],
        },
        {
            Id: 'cable',
            Brand: '',
            Name: 'Cable',
            Location: '',
            labels: [label('k1', 'Cable 1', 'Studio 2'), label('k2', 'Cable 2')],
        },
        { Id: 'empty', Brand: '', Name: 'Empty', Location: 'Studio 1', labels: [] },
    ];
    const labelsByType = groupInventoryLabels(labelled, 'type');
    assert(
        labelsByType.map((group) => group.title).join(',') === 'Cable,Canon · Camera',
        'label groups by type should sort by type name and skip types without labels',
    );
    assert(
        labelsByType[1].rows.map((row) => row.label.Id).join(',') === 'c1,c2',
        'labels inside a type group should sort by label name',
    );
    const labelsByLocation = groupInventoryLabels(labelled, 'location');
    assert(
        labelsByLocation.map((group) => group.title).join(',') === 'Studio 2,Studio 10,No location',
        'label groups by location should sort numerically with no location last',
    );
    assert(
        labelsByLocation[0].rows.map((row) => row.label.Id).join(',') === 'k1,c1' &&
            labelsByLocation[1].rows.map((row) => row.label.Id).join(',') === 'c2',
        'a label without its own location should count under its type location, types first by name',
    );
    const twoUnits = [label('u1', 'A'), label('u2', 'B')];
    assert(
        inventoryUnitCountText({ labels: twoUnits, TotalQuantity: 4 }) === '2 of 4',
        'the unit count should say how many of the total quantity have units',
    );
    assert(
        inventoryUnitCountText({ labels: twoUnits, TotalQuantity: null }) === '2',
        'the unit count should be the plain count when the type has no total quantity',
    );
}
