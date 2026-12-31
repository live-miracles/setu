import type { CSSProperties, ReactNode } from 'react';
import { BlockCard } from './block-card';

// Records (requests, users, departments) as rows of one bordered list. With the
// page to itself the list is a table: aligned columns under a heading row. Beside
// an open record, in a detail section and on a phone each row folds into a title
// and one line of details (see .record-list in input.css).

export function RecordList({
    columns,
    template,
    children,
}: {
    // The headings in display order: id (if the rows have one), title, details, status.
    columns: string[];
    // The matching `grid-template-columns`. Every row is its own grid, so the
    // tracks must not depend on content: lengths and `minmax(0, …fr)` only.
    template: string;
    children: ReactNode;
}) {
    return (
        <div className="record-list" style={{ '--record-columns': template } as CSSProperties}>
            {/* The rows are links that read on their own, so the headings are only visual. */}
            <div className="record-list-head" aria-hidden="true">
                {columns.map((column) => (
                    <span key={column}>{column}</span>
                ))}
            </div>
            {children}
        </div>
    );
}

export function RecordRow({
    id,
    leading,
    title,
    subtitle,
    details,
    status,
    href,
    selected,
    onClick,
}: {
    id?: string;
    // Sits before the title, e.g. a person's initials.
    leading?: ReactNode;
    title: ReactNode;
    subtitle?: ReactNode;
    // One per column; an empty one shows a dash in the table and nothing when folded.
    details: ReactNode[];
    status?: ReactNode;
    href?: string;
    selected?: boolean;
    onClick?: () => void;
}) {
    return (
        <BlockCard className="record-row" href={href} selected={selected} onClick={onClick}>
            <div className="record-title">
                {leading}
                <div className="min-w-0">
                    <div className="record-name">{title}</div>
                    {subtitle && <div className="record-subtitle">{subtitle}</div>}
                </div>
            </div>
            <div className="record-details">
                {id && <span className="record-id">{id}</span>}
                {details.map((detail, index) => (
                    <span key={index} className={detail ? undefined : 'is-empty'}>
                        {detail || '—'}
                    </span>
                ))}
            </div>
            <div className="record-status">{status}</div>
        </BlockCard>
    );
}
