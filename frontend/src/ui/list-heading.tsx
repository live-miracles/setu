import { useId, useState, type ReactNode } from 'react';
import { Input } from './form-kit';
import { Icon } from './icons';
import { Select } from './form-kit';
import { Button, Typography } from './kit';
import { useIsMobileViewport } from './viewport';
import type { ArchiveView } from './archive';

// The heading of a list page (requests, users, departments, inventory), so
// they all lay out the same way: the title on the left with the actions (scan,
// download) and the create button at the right of the same line, then a toolbar
// with the kind switch (`tabs`), the search box and the filters (`children`).
// On a phone all of that is one line, so the list starts near the top: the app
// header already names the page, the search and filters fold behind a button when
// they would need a second line, and the create button floats above the dock.
export function ListHeading({
    title,
    hint,
    tabs,
    actions,
    create,
    filtered = false,
    children,
}: {
    title: string;
    // One line under the title saying what the page lists.
    hint?: ReactNode;
    tabs?: ReactNode;
    actions?: ReactNode;
    // The page's main action, e.g. "New request".
    create?: ReactNode;
    // Whether a search or filter is narrowing the list, so folding them away does
    // not hide why records are missing.
    filtered?: boolean;
    children?: ReactNode;
}) {
    const mobile = useIsMobileViewport();
    const [filtersOpen, setFiltersOpen] = useState(false);
    const filtersId = useId();
    if (mobile) {
        const folds = Boolean(tabs || actions);
        const toggleLabel = filtered ? 'Search and filter (in use)' : 'Search and filter';
        return (
            <div className="list-heading">
                <Typography.Title level={2} className="sr-only">
                    {title}
                </Typography.Title>
                {folds && (
                    <div className="list-toolbar">
                        {tabs}
                        {actions && <div className="heading-actions">{actions}</div>}
                        {children && (
                            <span className="relative inline-flex">
                                <Button
                                    icon={<Icon name={filtersOpen ? 'close' : 'search'} />}
                                    onClick={() => setFiltersOpen(!filtersOpen)}
                                    aria-expanded={filtersOpen}
                                    aria-controls={filtersId}
                                    aria-label={toggleLabel}
                                    title={toggleLabel}
                                />
                                {filtered && (
                                    <span className="pointer-events-none absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-paper bg-accent" />
                                )}
                            </span>
                        )}
                    </div>
                )}
                {children && (
                    <div id={filtersId} className="board-filters" hidden={folds && !filtersOpen}>
                        {children}
                    </div>
                )}
                {create && <div className="page-create">{create}</div>}
            </div>
        );
    }
    return (
        <div className="list-heading">
            <div className="app-page-heading">
                <div>
                    <Typography.Title level={2}>{title}</Typography.Title>
                    {hint && <p className="m-0 mt-1 text-[13px] text-steel">{hint}</p>}
                </div>
                {(actions || create) && (
                    <div className="heading-actions">
                        {actions}
                        {create}
                    </div>
                )}
            </div>
            <div className="list-toolbar">
                {tabs}
                {children && <div className="board-filters">{children}</div>}
            </div>
        </div>
    );
}

// The search box of a list page. The magnifier is the submit button, so the box
// stays short enough to share a phone-width line with the filters. `noun` names
// what is searched for assistive technology; the placeholder stays short.
export function SearchBox({
    noun,
    value,
    onChange,
    onSubmit,
}: {
    noun: string;
    value: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
}) {
    const label = `Search ${noun}`;
    return (
        <div className="board-search">
            <Input
                allowClear
                enterKeyHint="search"
                prefix={
                    <button
                        type="button"
                        onClick={onSubmit}
                        aria-label={label}
                        title={label}
                        className="inline-flex cursor-pointer items-center bg-transparent p-2 -m-2 text-steel hover:text-accent">
                        <Icon name="search" />
                    </button>
                }
                placeholder="Search"
                aria-label={label}
                value={value}
                onChange={(event) => onChange(event.target.value)}
                onPressEnter={onSubmit}
            />
        </div>
    );
}

// Lists of things that can be archived (inventory, users) show either the ones
// in use or the archived ones.
export function ArchiveViewSelect({
    value,
    onChange,
}: {
    value: ArchiveView;
    onChange: (value: ArchiveView) => void;
}) {
    return (
        <Select
            value={value}
            onChange={(next) => onChange(next as ArchiveView)}
            aria-label="Show active or archived"
            options={[
                { value: 'active', label: 'Active' },
                { value: 'archived', label: 'Archived' },
            ]}
        />
    );
}
