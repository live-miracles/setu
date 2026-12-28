import { Space, Tag, Typography } from '../ui/kit';
import { formatProgramDateRangeFromBounds } from './format';
import { BlockCard } from './block-card';
import { requestStatusTagColor } from './request-status';
import { isRequestOverdue } from '../workflows';
import { useDepartments } from './reference';

type RequestBlockProps = {
    kind: 'program' | 'inventory';
    row: ProgramRequestDTO | InventoryRequestDTO;
    href?: string;
    // The request currently open beside the list.
    selected?: boolean;
    onClick?: () => void;
};

export function statusLabel(status: string): string {
    return status.charAt(0).toUpperCase() + status.slice(1);
}

// The department the request was made for (not the requester's current one):
// its short name, or its full name when it has no short name.
export function departmentLabel(
    row: ProgramRequestDTO | InventoryRequestDTO,
    departments: Department[],
): string {
    const department = departments.find((candidate) => candidate.Id === row.DepartmentId);
    return department?.ShortName || row.departmentName || '—';
}

export function RequestBlock({ kind, row, href, selected, onClick }: RequestBlockProps) {
    const departments = useDepartments();
    const program = kind === 'program';
    const overdue = !program && isRequestOverdue(row as InventoryRequestDTO);
    return (
        <BlockCard className="request-block" href={href} selected={selected} onClick={onClick}>
            <Space direction="vertical" size={4} className="request-block-content">
                <div className="request-block-heading">
                    {/* One unbreakable line: the id and dates are never split; if
                        the card is ever too narrow the line is cut with an
                        ellipsis instead. */}
                    <Typography.Text type="secondary" className="request-block-meta">
                        {`${program ? 'PRG' : 'REQ'}-${row.DisplayId} · ${formatProgramDateRangeFromBounds(
                            program
                                ? (row as ProgramRequestDTO).sessionStart
                                : (row as InventoryRequestDTO).StartDate,
                            program
                                ? (row as ProgramRequestDTO).sessionEnd
                                : (row as InventoryRequestDTO).EndDate,
                        )}`}
                    </Typography.Text>
                    <Tag color={requestStatusTagColor(row.Status, overdue)}>
                        {statusLabel(row.Status)}
                    </Tag>
                </div>
                <Typography.Text strong className="text-[15px]">
                    {program
                        ? `${(row as ProgramRequestDTO).Language} · ${(row as ProgramRequestDTO).Type} · ${(row as ProgramRequestDTO).Name}`
                        : (row as InventoryRequestDTO).Name || 'Unnamed request'}
                </Typography.Text>
                {overdue && (
                    <Typography.Text type="danger" strong>
                        Equipment return overdue.
                    </Typography.Text>
                )}
                <Typography.Text type="secondary">
                    {[
                        row.userName || 'Unknown requester',
                        departmentLabel(row, departments),
                        ...(program && (row as ProgramRequestDTO).placeName
                            ? [(row as ProgramRequestDTO).placeName]
                            : []),
                    ].join(' · ')}
                </Typography.Text>
            </Space>
        </BlockCard>
    );
}
