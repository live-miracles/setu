import type { ReactNode } from 'react';
import { Tag } from '../ui/kit';
import { formatProgramDateRangeFromBounds } from './format';
import { RecordList, RecordRow } from './record-list';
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

const PROGRAM_COLUMNS = [
    'ID',
    'Program',
    'Dates',
    'Type',
    'Language',
    'Requested by',
    'Department',
    'Place',
    'Status',
];
const INVENTORY_COLUMNS = [
    'ID',
    'Event / Purpose',
    'Dates',
    'Requested by',
    'Department',
    'Status',
];

export function RequestList({
    kind,
    children,
}: {
    kind: RequestBlockProps['kind'];
    children: ReactNode;
}) {
    const program = kind === 'program';
    return (
        <RecordList
            columns={program ? PROGRAM_COLUMNS : INVENTORY_COLUMNS}
            template={
                program
                    ? '4rem minmax(0,2.4fr) minmax(0,1.5fr) minmax(0,1.1fr) minmax(0,0.9fr) minmax(0,1.3fr) minmax(5rem,1fr) minmax(0,1.1fr) 6rem'
                    : '4rem minmax(0,2.4fr) minmax(0,1.6fr) minmax(0,1.3fr) minmax(0,1fr) 6rem'
            }>
            {children}
        </RecordList>
    );
}

export function RequestBlock({ kind, row, href, selected, onClick }: RequestBlockProps) {
    const departments = useDepartments();
    const program = kind === 'program' ? (row as ProgramRequestDTO) : null;
    const inventory = kind === 'inventory' ? (row as InventoryRequestDTO) : null;
    const overdue = Boolean(inventory && isRequestOverdue(inventory));
    return (
        <RecordRow
            href={href}
            selected={selected}
            onClick={onClick}
            id={`${program ? 'PRG' : 'REQ'}-${row.DisplayId}`}
            // A program of a listed type may have no title of its own.
            title={row.Name || program?.Type || 'Unnamed request'}
            subtitle={
                overdue && (
                    <span className="font-medium text-error-text">Equipment return overdue</span>
                )
            }
            details={[
                program
                    ? formatProgramDateRangeFromBounds(program.sessionStart, program.sessionEnd)
                    : inventory &&
                      formatProgramDateRangeFromBounds(inventory.StartDate, inventory.EndDate),
                ...(program ? [program.Type, program.Language] : []),
                row.userName || 'Unknown requester',
                departmentLabel(row, departments),
                ...(program ? [program.placeName] : []),
            ]}
            status={
                <Tag dot color={requestStatusTagColor(row.Status, overdue)}>
                    {statusLabel(row.Status)}
                </Tag>
            }
        />
    );
}
