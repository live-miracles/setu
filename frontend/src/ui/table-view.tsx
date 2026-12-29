import type { ReactNode } from 'react';
import { Input } from '../ui/form-kit';
import { Card, Space, Tag } from '../ui/kit';
import { Icon } from '../ui/icons';

interface TableViewProps {
    title: string;
    count: ReactNode;
    action?: ReactNode;
    searchValue?: string;
    onSearch?: (value: string) => void;
    searchPlaceholder?: string;
    // Buttons under the rows; they stay in view while the rows scroll.
    footer?: ReactNode;
    children: ReactNode;
}

// Shared table chrome. The table itself stays with the page so each resource
// can keep its own columns, row actions, empty state, and responsive behavior.
export function TableView({
    title,
    count,
    action,
    searchValue,
    onSearch,
    searchPlaceholder = 'Search',
    footer,
    children,
}: TableViewProps) {
    return (
        <Card
            className="table-view"
            title={
                <Space size="small">
                    <span>{title}</span>
                    <Tag>{count}</Tag>
                </Space>
            }
            extra={action}>
            {onSearch && (
                <div className="table-search">
                    <Input
                        allowClear
                        prefix={<Icon name="search" />}
                        placeholder={searchPlaceholder}
                        aria-label={searchPlaceholder}
                        value={searchValue}
                        onChange={(event) => onSearch(event.target.value)}
                        onPressEnter={() => onSearch(searchValue || '')}
                    />
                </div>
            )}
            <div className="table-view-body">{children}</div>
            {footer && <div className="mt-3 flex flex-none flex-wrap gap-2">{footer}</div>}
        </Card>
    );
}
