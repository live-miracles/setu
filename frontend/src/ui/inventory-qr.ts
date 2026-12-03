export function parseInventoryQrValue(
    types: InventoryTypeDTO[],
    decodedValue: string,
): { type: InventoryTypeDTO; labelId: string | null } | null {
    const value = decodedValue.trim();
    if (/^\d+(?:-\d+)?$/.test(value)) {
        // Codes are entered into "00-00" fields, so "02" must match display id 2.
        const [inventoryTypeCode, labelCode] = value.split('-').map((code) => String(Number(code)));
        const type = types.find((entry) => String(entry.DisplayId) === inventoryTypeCode);
        if (!type) return null;
        if (labelCode === undefined) return { type, labelId: null };
        const label = (type.labels || []).find((entry) => String(entry.DisplayId) === labelCode);
        return label ? { type, labelId: label.Id } : null;
    }
    const [inventoryTypeId, labelId, ...extra] = value.split(':');
    if (extra.length > 0 || !inventoryTypeId) return null;
    const type = types.find((entry) => entry.Id === inventoryTypeId);
    if (!type) return null;
    if (!labelId) return { type, labelId: null };
    const label = (type.labels || []).find((entry) => entry.Id === labelId);
    return label ? { type, labelId } : null;
}

export function findInventoryTypeByQrValue(
    types: InventoryTypeDTO[],
    decodedValue: string,
): InventoryTypeDTO | null {
    return parseInventoryQrValue(types, decodedValue)?.type || null;
}

export function addScannedInventoryItem(
    items: InventoryItemDTO[],
    inventoryTypeId: string,
    labelId?: string | null,
): InventoryItemDTO[] {
    const existingIndex = items.findIndex((item) => item.InventoryTypeId === inventoryTypeId);
    if (existingIndex === -1) {
        return [
            ...items,
            {
                InventoryTypeId: inventoryTypeId,
                Quantity: 1,
                Condition: '',
                itemName: '',
                labels: labelId ? [labelId] : [],
            },
        ];
    }
    return items.map((item, index) =>
        index === existingIndex
            ? {
                  ...item,
                  Quantity: item.Quantity + 1,
                  labels: labelId
                      ? Array.from(new Set([...(item.labels || []), labelId]))
                      : item.labels || [],
              }
            : { ...item },
    );
}

export function addScannedInventoryItemForIssue(
    items: InventoryItemDTO[],
    inventoryTypeId: string,
    labelId?: string | null,
): InventoryItemDTO[] {
    const existingIndex = items.findIndex((item) => item.InventoryTypeId === inventoryTypeId);
    if (existingIndex === -1) {
        return addScannedInventoryItem(items, inventoryTypeId, labelId);
    }
    if (!labelId) return items.map((item) => ({ ...item, labels: item.labels || [] }));
    return items.map((item, index) => {
        if (index !== existingIndex) return { ...item };
        const labels = Array.from(new Set([...(item.labels || []), labelId]));
        return { ...item, Quantity: Math.max(item.Quantity, labels.length), labels };
    });
}

export function inventoryItemHasLabel(
    item: InventoryItemDTO | undefined,
    labelId: string,
): boolean {
    return Boolean(
        item?.labels?.some((label) =>
            typeof label === 'string' ? label === labelId : label.Id === labelId,
        ),
    );
}

export function inventoryQrValue(
    inventoryType: Pick<InventoryTypeDTO, 'Id' | 'DisplayId'>,
    label?: Pick<InventoryLabel, 'Id' | 'DisplayId'> | null,
): string {
    return label
        ? `${inventoryType.DisplayId}-${label.DisplayId}`
        : String(inventoryType.DisplayId);
}

export function inventoryTypeDisplayName(type: { Brand?: unknown; Name?: unknown }): string {
    return [type.Brand, type.Name]
        .map((value) => String(value || '').trim())
        .filter(Boolean)
        .join(' · ');
}

export function inventoryTypeQrLabel(name: string, maxLength = 32): string {
    const value = name.trim();
    if (value.length <= maxLength) return value;
    return value.slice(0, Math.max(1, maxLength - 1)).trimEnd() + '…';
}

// Compares label names alphabetically, treating digit runs as numbers so
// "Cable 5" comes before "Cable 10".
export function compareLabelNames(a: string, b: string): number {
    return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' });
}

// A label's name is optional; an unnamed one is shown by its item number (the
// second number of its QR code).
export function inventoryLabelDisplayName(label: Pick<InventoryLabel, 'Name' | 'DisplayId'>) {
    return label.Name.trim() || `#${label.DisplayId}`;
}

// The count beside a type's Units table: how many units it has, and out of the
// type's total quantity when one is set ("3 of 4"), so a unit reads as one of
// the pieces that quantity counts.
export function inventoryUnitCountText(
    type: Pick<InventoryTypeDTO, 'labels' | 'TotalQuantity'>,
): string {
    const units = (type.labels || []).length;
    const total = type.TotalQuantity == null ? null : Number(type.TotalQuantity);
    return total == null || Number.isNaN(total) ? String(units) : `${units} of ${total}`;
}

export function sortInventoryLabels(labels: InventoryLabel[] = []): InventoryLabel[] {
    return [...labels].sort((a, b) =>
        compareLabelNames(inventoryLabelDisplayName(a), inventoryLabelDisplayName(b)),
    );
}

// A type's labels ordered by the location each sits in (its own, else the
// type's; labels without any last), then by label name.
export function sortInventoryLabelsByLocation(
    type: Pick<InventoryTypeDTO, 'Location' | 'labels'>,
): InventoryLabel[] {
    return [...(type.labels || [])].sort(
        (a, b) =>
            compareGroupKeys(
                inventoryLabelLocationKey(type, a),
                inventoryLabelLocationKey(type, b),
            ) || compareLabelNames(inventoryLabelDisplayName(a), inventoryLabelDisplayName(b)),
    );
}

export type InventoryGroupBy = 'brand' | 'location' | 'serial';

export type InventoryGroup<T> = { key: string; title: string; rows: T[] };

// The location one labelled unit sits in: its own Location, else the type's.
export function inventoryLabelLocationKey(
    type: { Location?: unknown },
    label: { Location?: unknown },
): string {
    return String(label.Location || '').trim() || String(type.Location || '').trim();
}

// Orders group keys alphabetically (numbers compared numerically), with the
// empty key (no brand / no location) last.
export function compareGroupKeys(a: string, b: string): number {
    return a && b ? compareLabelNames(a, b) : a ? -1 : b ? 1 : 0;
}

// Groups inventory types by brand or location. Groups sort alphabetically
// (numbers compared numerically), types inside a group by display name, and
// types without a value land in a trailing "No brand" / "No location" group.
// By serial, all types form one list ordered by their QR number (DisplayId).
export function groupInventoryTypes<
    T extends { DisplayId?: unknown; Brand?: unknown; Name?: unknown; Location?: unknown },
>(rows: T[], groupBy: InventoryGroupBy): InventoryGroup<T>[] {
    if (groupBy === 'serial') {
        const serial = (row: T) => {
            const value = Number(row.DisplayId);
            return Number.isFinite(value) ? value : Number.MAX_SAFE_INTEGER;
        };
        return [
            {
                key: 'serial',
                title: 'All by QR number',
                rows: [...rows].sort((a, b) => serial(a) - serial(b)),
            },
        ];
    }
    const field = groupBy === 'brand' ? 'Brand' : 'Location';
    const groups = new Map<string, T[]>();
    rows.forEach((row) => {
        const key = String(row[field] || '').trim();
        groups.set(key, [...(groups.get(key) || []), row]);
    });
    return [...groups.entries()]
        .sort(([a], [b]) => compareGroupKeys(a, b))
        .map(([key, groupRows]) => ({
            key,
            title: key || (groupBy === 'brand' ? 'No brand' : 'No location'),
            rows: [...groupRows].sort((a, b) =>
                compareLabelNames(inventoryTypeDisplayName(a), inventoryTypeDisplayName(b)),
            ),
        }));
}

export type InventoryLabelGroupBy = 'type' | 'location';

export type LabelledUnit<T> = { type: T; label: InventoryLabel };

// Groups every label of every type by its type, or by the location it sits in
// (its own, else its type's). Groups sort alphabetically (numbers compared
// numerically, "No location" last); inside a group, labels sort by name, and in
// a location group by their type's name first. Types without labels have no
// group.
export function groupInventoryLabels<
    T extends { Id: unknown; Brand?: unknown; Name?: unknown; Location?: unknown },
>(types: T[], groupBy: InventoryLabelGroupBy): InventoryGroup<LabelledUnit<T>>[] {
    const typeName = (type: T) => inventoryTypeDisplayName(type);
    const byLabelName = (a: LabelledUnit<T>, b: LabelledUnit<T>) =>
        compareLabelNames(inventoryLabelDisplayName(a.label), inventoryLabelDisplayName(b.label));
    const groups = new Map<string, { title: string; rows: LabelledUnit<T>[] }>();
    types.forEach((type) =>
        (((type as { labels?: InventoryLabel[] }).labels ?? []) as InventoryLabel[]).forEach(
            (label) => {
                const key =
                    groupBy === 'type' ? String(type.Id) : inventoryLabelLocationKey(type, label);
                const title =
                    groupBy === 'type'
                        ? typeName(type) || 'Unnamed equipment'
                        : key || 'No location';
                const group = groups.get(key) ?? { title, rows: [] };
                group.rows.push({ type, label });
                groups.set(key, group);
            },
        ),
    );
    return [...groups.entries()]
        .map(([key, group]) => ({ key, ...group }))
        .sort((a, b) =>
            groupBy === 'type'
                ? compareLabelNames(a.title, b.title)
                : compareGroupKeys(a.key, b.key),
        )
        .map((group) => ({
            ...group,
            rows: [...group.rows].sort(
                (a, b) =>
                    (groupBy === 'location'
                        ? compareLabelNames(typeName(a.type), typeName(b.type))
                        : 0) || byLabelName(a, b),
            ),
        }));
}
