// Archived inventory types, labels and users stay on every request, comment
// and shift that mentions them, but leave the pickers (migration
// 20261203010000_archive.sql). A picker keeps a value that is already chosen,
// so editing an older record never silently drops it.
export function withoutArchived<T extends { Archived?: boolean }>(
    rows: T[],
    keep: (row: T) => boolean = () => false,
): T[] {
    return rows.filter((row) => !row.Archived || keep(row));
}

// Lists of archivable things show either what is in use or what is archived,
// never both: archived ones are only looked at to check or unarchive them.
export type ArchiveView = 'active' | 'archived';

export function inArchiveView(row: { Archived?: boolean }, view: ArchiveView): boolean {
    return view === 'archived' ? Boolean(row.Archived) : !row.Archived;
}

// What the Labels view lists under Archived: archived labels, and every label
// of an archived type (they are out of use with it).
export function archivedInventory(types: InventoryTypeDTO[]): InventoryTypeDTO[] {
    return types
        .map((type) => ({
            ...type,
            labels: type.Archived
                ? type.labels || []
                : (type.labels || []).filter((label) => label.Archived),
        }))
        .filter((type) => type.labels.length > 0);
}

// The catalogue as it is in use now: no archived types, and only the labels
// still in use on the rest. Used for the printable QR sheet.
export function activeInventory(types: InventoryTypeDTO[]): InventoryTypeDTO[] {
    return types
        .filter((type) => !type.Archived)
        .map((type) => ({ ...type, labels: withoutArchived(type.labels || []) }));
}
