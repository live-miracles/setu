import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Button, Card, Empty, Table, Typography } from '../ui/kit';
import { Select } from '../ui/form-kit';
import { Icon } from '../ui/icons';
import { ListHeading, SearchBox } from '../ui/list-heading';
import { showErrorAlert } from '../ui/feedback';
import { formatDateTime } from '../ui/format';
import { matchesSearch } from '../ui/search';
import { ActionConfirmation } from './action-confirmation';

const TRASH_KIND_LABELS: Record<TrashKind, string> = {
    inventory_request: 'Inventory request',
    program_request: 'Program request',
    inventory_type: 'Inventory type',
    inventory_label: 'Inventory label',
    user: 'User',
    department: 'Department',
};

// Deleted inventory types, labels, users, departments and requests stay here for 30 days
// (migration 20261203000000_trash_bin.sql); an administrator can put them back.
// The route and the menu item are for administrators only (app.tsx, shell.tsx).
export function TrashPage() {
    const queryClient = useQueryClient();
    const [rows, setRows] = useState<TrashItemDTO[]>([]);
    const [loading, setLoading] = useState(true);
    const [restoringId, setRestoringId] = useState('');
    const [confirmRestore, setConfirmRestore] = useState<TrashItemDTO | null>(null);
    const [search, setSearch] = useState('');
    const [appliedSearch, setAppliedSearch] = useState('');
    const [kind, setKind] = useState<TrashKind | ''>('');

    useEffect(() => {
        let active = true;
        void api
            .listTrash()
            .then((loaded) => {
                if (active) setRows(loaded);
            })
            .catch(showErrorAlert)
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, []);

    async function restore(row: TrashItemDTO) {
        setRestoringId(row.Id);
        try {
            await api.restoreFromTrash(row.Id);
            setRows((current) => current.filter((entry) => entry.Id !== row.Id));
            // A restore can bring back anything (requests, catalogue, people).
            await queryClient.invalidateQueries();
        } catch (error) {
            showErrorAlert(error);
        } finally {
            setRestoringId('');
        }
    }

    const shown = rows.filter(
        (row) =>
            (!kind || row.Kind === kind) &&
            matchesSearch(appliedSearch, [row.Name, row.Detail, row.DeletedByName]),
    );

    return (
        <section className="app-page">
            <ListHeading title={<Typography.Title level={2}>Trash</Typography.Title>}>
                <SearchBox
                    noun="trash"
                    value={search}
                    onChange={(value) => {
                        setSearch(value);
                        if (!value) setAppliedSearch('');
                    }}
                    onSubmit={() => setAppliedSearch(search)}
                />
                <Select
                    value={kind}
                    onChange={(value) => setKind(value as TrashKind | '')}
                    aria-label="Show items of type"
                    options={[
                        { value: '', label: 'Everything' },
                        ...(Object.keys(TRASH_KIND_LABELS) as TrashKind[]).map((value) => ({
                            value,
                            label: TRASH_KIND_LABELS[value],
                        })),
                    ]}
                />
            </ListHeading>
            <Card className="settings-form-card" loading={loading}>
                <Typography.Paragraph type="secondary">
                    Deleted inventory types, inventory labels, users, departments and requests stay
                    here for 30 days, then they are removed for good. Things that are no longer in
                    use but appear on past requests are archived instead of deleted.
                </Typography.Paragraph>
                <Table<TrashItemDTO>
                    rowKey="Id"
                    dataSource={shown}
                    locale={{
                        emptyText: (
                            <Empty
                                description={
                                    rows.length ? 'Nothing matches.' : 'The trash is empty.'
                                }
                            />
                        ),
                    }}
                    columns={[
                        {
                            title: 'Item',
                            key: 'item',
                            render: (_value, row) => (
                                <div className="grid gap-0.5">
                                    <span className="font-medium">{row.Name || 'Untitled'}</span>
                                    <Typography.Text type="secondary" className="text-xs">
                                        {[TRASH_KIND_LABELS[row.Kind], row.Detail]
                                            .filter(Boolean)
                                            .join(' · ')}
                                    </Typography.Text>
                                    <Typography.Text type="secondary" className="text-xs">
                                        Deleted {formatDateTime(row.DeletedAt)}
                                        {row.DeletedByName ? ` by ${row.DeletedByName}` : ''} ·
                                        removed for good {formatDateTime(row.PurgeAt)}
                                    </Typography.Text>
                                </div>
                            ),
                        },
                        {
                            key: 'restore',
                            align: 'right',
                            render: (_value, row) => (
                                <Button
                                    size="small"
                                    tone="green"
                                    icon={<Icon name="history" />}
                                    loading={restoringId === row.Id}
                                    disabled={Boolean(restoringId) && restoringId !== row.Id}
                                    onClick={() => setConfirmRestore(row)}>
                                    Restore
                                </Button>
                            ),
                        },
                    ]}
                />
            </Card>
            {confirmRestore && (
                <ActionConfirmation
                    action="restore"
                    description={`Restore “${confirmRestore.Name || 'Untitled'}” (${TRASH_KIND_LABELS[confirmRestore.Kind].toLowerCase()})? It comes back with the same details and leaves the trash.`}
                    onCancel={() => setConfirmRestore(null)}
                    onConfirm={async () => {
                        const row = confirmRestore;
                        setConfirmRestore(null);
                        await restore(row);
                    }}
                />
            )}
        </section>
    );
}
