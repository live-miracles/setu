import { useEffect, useRef, useState, type ReactNode } from 'react';
import { withoutArchived } from '../ui/archive';
import { useCreate, useList } from '../ui/resources';
import { Field, MultiSelect, Select } from '../ui/form-kit';
import {
    Pagination,
    Card,
    CountBadge,
    Button,
    Empty,
    SegmentedControl,
    Typography,
} from '../ui/kit';
import { Icon } from '../ui/icons';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
    useDepartments,
    useHomeContent,
    useMe,
    useProgramLanguages,
    useProgramTypes,
    useUsers,
} from '../ui/reference';
import { inventoryRequestPath, programRequestPath } from '../paths';
import {
    WORKBENCH_SEARCH_QUERY_PARAM,
    WORKBENCH_STATUS_QUERY_PARAM,
    WORKBENCH_VIEW_QUERY_PARAM,
} from '../config';
import { createRecordDestination } from '../ui/create-record';
import {
    REQUEST_KINDS,
    requestKindLabel,
    requestKindPath,
    writeLastRequestKind,
    type RequestKind,
} from '../ui/request-kind';
import { visibleRequestKinds } from '../ui/views';
import { RequestBlock } from '../ui/request-block';
import { MasterDetail } from '../ui/master-detail';
import { AppLoading, setAppLoading } from '../ui/app-loading';
import { addDays, formatDateTimeLocal, toIsoDate } from '../ui/date';
import { canApprove, canWrite } from '../workflows';
import { Modal } from '../ui/overlay-kit';
import { SaveFooter, TextField } from './form-fields';
import { ListHeading, SearchBox } from '../ui/list-heading';
import { Page } from './page';
import { useSave } from './save-hooks';

export const OTHER_PROGRAM_TYPE = 'Other';
export const requesterOptionLabel = (user: UserDTO): string => user.Name + ' <' + user.Email + '>';

const REQUEST_FILTER_STORAGE_PREFIX = 'setu:request-board-filter';

function readRequestFilter(key: string): string | null {
    if (typeof window === 'undefined') return null;
    try {
        return window.localStorage.getItem(`${REQUEST_FILTER_STORAGE_PREFIX}:${key}`);
    } catch {
        return null;
    }
}

function writeRequestFilter(key: string, value: string): void {
    if (typeof window === 'undefined') return;
    try {
        window.localStorage.setItem(`${REQUEST_FILTER_STORAGE_PREFIX}:${key}`, value);
    } catch {
        // Private browsing or disabled storage should not prevent filtering.
    }
}

// Archived program types are left out; the request's own type (`current`) stays.
export function programTypeOptions(programTypes: ProgramType[], current = ''): string[] {
    const names = [
        ...withoutArchived(programTypes).map((programType) => programType.Name),
        OTHER_PROGRAM_TYPE,
    ];
    if (current) names.unshift(current);
    return names.filter(
        (name, index) =>
            Boolean(name) &&
            names.findIndex((candidate) => candidate.toLowerCase() === name.toLowerCase()) ===
                index,
    );
}

export function defaultSessionDraft(sessions: ProgramSession[]): ProgramSession {
    const draftDate = new Date();
    let startDate = new Date(draftDate);
    let endDate = new Date(draftDate);

    if (sessions.length) {
        const lastSession = sessions.reduce((latest, session) =>
            new Date(session.EndDateTime).getTime() > new Date(latest.EndDateTime).getTime()
                ? session
                : latest,
        );
        const lastStart = new Date(lastSession.StartDateTime);
        const lastEnd = new Date(lastSession.EndDateTime);
        startDate = new Date(lastEnd);
        startDate.setDate(startDate.getDate() + 1);
        startDate.setHours(lastStart.getHours(), lastStart.getMinutes(), 0, 0);
        endDate = new Date(startDate);
        endDate.setHours(lastEnd.getHours(), lastEnd.getMinutes(), 0, 0);
    } else {
        startDate.setHours(13, 0, 0, 0);
        endDate.setHours(14, 0, 0, 0);
    }

    return {
        Name: '',
        Type: '',
        StartDateTime: formatDateTimeLocal(startDate),
        EndDateTime: formatDateTimeLocal(endDate),
    };
}

export function RequestBoard({
    kind,
    renderDetail,
}: {
    kind: RequestKind;
    // The open request (from the URL) shows beside the list on wide screens.
    renderDetail: (id: string) => ReactNode;
}) {
    const isInventory = kind === 'inventory';
    const isProgram = kind === 'programs';
    const me = useMe();
    const homeContent = useHomeContent();
    const navigate = useNavigate();
    // The Requests tab reopens on the kind the person looked at last.
    useEffect(() => writeLastRequestKind(kind), [kind]);
    const { id: detailId = null } = useParams<{ id: string }>();
    const [searchParams, setSearchParams] = useSearchParams();
    const [search, setSearch] = useState(searchParams.get(WORKBENCH_SEARCH_QUERY_PARAM) || '');
    const [appliedSearch, setAppliedSearch] = useState(
        searchParams.get(WORKBENCH_SEARCH_QUERY_PARAM) || '',
    );
    const filterStorageScope = isInventory ? 'inventory' : 'programs';
    const viewStorageKey = `${filterStorageScope}:view`;
    const statusStorageKey = `${filterStorageScope}:status`;
    const [view, setView] = useState(
        () =>
            searchParams.get(WORKBENCH_VIEW_QUERY_PARAM) ||
            readRequestFilter(viewStorageKey) ||
            'active',
    );
    const statuses = isInventory
        ? ['draft', 'submitted', 'issued', 'closed', 'rejected', 'cancelled']
        : ['draft', 'submitted', 'approved', 'rejected', 'cancelled'];
    // Finished requests stay hidden until the user opts in via the status filter.
    const hiddenByDefault = ['closed', 'rejected', 'cancelled'];
    const defaultStatuses = statuses.filter((status) => !hiddenByDefault.includes(status));
    const [selectedStatuses, setSelectedStatuses] = useState<string[]>(() => {
        const value = searchParams.get(WORKBENCH_STATUS_QUERY_PARAM);
        if (value !== null) {
            return value.split(',').filter((status) => statuses.includes(status));
        }
        const storedValue = readRequestFilter(statusStorageKey);
        return storedValue === null
            ? defaultStatuses
            : storedValue.split(',').filter((status) => statuses.includes(status));
    });
    const [page, setPage] = useState(1);
    const [creating, setCreating] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const pageSize = 25;
    const resource = isInventory ? 'inventory-requests' : 'program-requests';
    const dateScope = view === 'past' ? 'past' : view === 'active' ? 'ongoing-future' : '';
    const { result, query } = useList<InventoryRequestDTO | ProgramRequestDTO>({
        resource,
        pagination: { currentPage: page, pageSize },
        filters: [
            { field: 'q', operator: 'eq', value: appliedSearch },
            {
                field: 'statuses',
                operator: 'eq',
                // An empty checkbox selection is different from an omitted filter;
                // the backend's explicit sentinel keeps it from meaning "all".
                value: selectedStatuses.length ? selectedStatuses : ['__none__'],
            },
            ...(isProgram
                ? [{ field: 'dateScope', operator: 'eq' as const, value: dateScope }]
                : []),
        ],
        sorters: [{ field: isProgram ? 'sessionStart' : 'startDate', order: 'asc' }],
    });
    // Only the inventory list reports per-status counts.
    const statusCounts: Record<string, number> | undefined = query.data?.statusCounts;
    const rows = result.data;
    const loading = query.isLoading;
    const open = (id: string) =>
        navigate(isInventory ? inventoryRequestPath(id) : programRequestPath(id));
    const hrefFor = (id: string) =>
        isInventory ? inventoryRequestPath(id) : programRequestPath(id);
    const title = requestKindLabel(kind);
    const requestNoun = isInventory ? 'inventory request' : 'program request';
    const visibleKinds = visibleRequestKinds(homeContent);
    const switchKinds = REQUEST_KINDS.filter(
        (value) => value === kind || visibleKinds.includes(value),
    );
    const label = (status: string) => status.charAt(0).toUpperCase() + status.slice(1);
    const updateQuery = (key: string, value: string) => {
        setSearchParams(
            (prev) => {
                const next = new URLSearchParams(prev);
                if (value && value !== 'all') next.set(key, value);
                else next.delete(key);
                return next;
            },
            { replace: true },
        );
    };
    const submitSearch = () => {
        setAppliedSearch(search);
        setPage(1);
        updateQuery(WORKBENCH_SEARCH_QUERY_PARAM, search);
    };

    const filter = (
        <>
            {isProgram && (
                <Select
                    value={view}
                    aria-label="Program date range"
                    onChange={(value) => {
                        setView(value);
                        writeRequestFilter(viewStorageKey, value);
                        setPage(1);
                        updateQuery(WORKBENCH_VIEW_QUERY_PARAM, value);
                    }}>
                    <Select.Option value="all">All</Select.Option>
                    <Select.Option value="active">Future</Select.Option>
                    <Select.Option value="past">Past</Select.Option>
                </Select>
            )}
            <MultiSelect
                aria-label={`${title} statuses`}
                renderValue={(selected) => `${selected.length} statuses`}
                placeholder="Filter by status"
                className="min-w-[7.25rem]"
                value={selectedStatuses}
                onChange={(next) => {
                    setSelectedStatuses(next);
                    writeRequestFilter(statusStorageKey, next.join(','));
                    setPage(1);
                    updateQuery(WORKBENCH_STATUS_QUERY_PARAM, next.join(','));
                }}
                options={statuses.map((status) => ({ label: label(status), value: status }))}
                optionRender={
                    statusCounts
                        ? (option) => (
                              <div className="flex items-center justify-between gap-2">
                                  {option.label}
                                  <CountBadge
                                      count={statusCounts[String(option.value)] || 0}
                                      showZero
                                      overflowCount={9999}
                                  />
                              </div>
                          )
                        : undefined
                }
            />
        </>
    );
    const boardFilters = (
        <>
            <SearchBox
                noun={title.toLowerCase()}
                value={search}
                onChange={setSearch}
                onSubmit={submitSearch}
            />
            {filter}
        </>
    );
    if (submitting) {
        return (
            <Page className="app-page-board" title={title}>
                <AppLoading inline />
            </Page>
        );
    }
    const heading = (
        <ListHeading
            /* Each kind keeps its own filters, so switching starts that kind's
               list afresh at its plain path. A kind an admin hid is not
               offered, unless it is the one open (opened by a link). With a
               single kind left there is nothing to switch. */
            title={
                switchKinds.length > 1 ? (
                    <>
                        <h2 className="sr-only">Requests</h2>
                        <SegmentedControl
                            aria-label="Request type"
                            value={kind}
                            options={switchKinds.map((value) => ({
                                value,
                                label: requestKindLabel(value),
                            }))}
                            onChange={(value) => navigate(requestKindPath(value))}
                        />
                    </>
                ) : (
                    <Typography.Title level={2}>{title}</Typography.Title>
                )
            }
            actions={
                canWrite(me) && (
                    <Button
                        type="primary"
                        icon={<Icon name="plus" />}
                        onClick={() => setCreating(true)}
                        title={`New ${requestNoun}`}>
                        New request
                    </Button>
                )
            }>
            {boardFilters}
        </ListHeading>
    );
    const list = (
        <div className="request-list">
            {loading && <Typography.Text type="secondary">Loading requests…</Typography.Text>}
            {/* Rows stay put while a refresh is in flight: every mutation
                refetches the list, and blanking the board on each one flashed
                an empty list between the two renders. */}
            {rows.map((row) =>
                isProgram ? (
                    <RequestBlock
                        key={row.Id}
                        kind="program"
                        row={row as ProgramRequestDTO}
                        href={hrefFor(row.Id)}
                        selected={row.Id === detailId}
                        onClick={() => open(row.Id)}
                    />
                ) : (
                    <RequestBlock
                        key={row.Id}
                        kind="inventory"
                        row={row as InventoryRequestDTO}
                        href={hrefFor(row.Id)}
                        selected={row.Id === detailId}
                        onClick={() => open(row.Id)}
                    />
                ),
            )}
            {!loading && !rows.length && <Empty description="No requests" />}
            {(result.total ?? 0) > pageSize && (
                <Pagination
                    current={page}
                    pageSize={pageSize}
                    total={result.total ?? 0}
                    showSizeChanger={false}
                    onChange={setPage}
                />
            )}
        </div>
    );
    return (
        <MasterDetail
            heading={heading}
            list={list}
            detail={detailId ? renderDetail(detailId) : null}
            detailKey={detailId ?? ''}
            narrowListClassName="app-page-board">
            {creating && (
                <Modal title={`New ${requestNoun}`} close={() => setCreating(false)}>
                    <CreateRecord
                        kind={kind}
                        onClose={() => setCreating(false)}
                        onSubmitStart={() => {
                            setCreating(false);
                            setSubmitting(true);
                        }}
                        onSubmitEnd={() => setSubmitting(false)}
                    />
                </Modal>
            )}
        </MasterDetail>
    );
}

export function RequestTable(props: {
    kind: RequestKind;
    renderDetail: (id: string) => ReactNode;
}) {
    return <RequestBoard {...props} />;
}

// The create form as its own page (/programs/new, /inventory/new); the boards open
// the same form in a modal.
export function CreateRecordPage({ kind, onClose }: { kind: RequestKind; onClose: () => void }) {
    return (
        <Page
            title={kind === 'programs' ? 'New program request' : 'New inventory request'}
            className="mx-auto max-w-[42rem]">
            <Card>
                <CreateRecord kind={kind} onClose={onClose} />
            </Card>
        </Page>
    );
}

export function CreateRecord({
    kind,
    onClose,
    onSubmitStart,
    onSubmitEnd,
}: {
    kind: RequestKind;
    onClose: () => void;
    onSubmitStart?: () => void;
    onSubmitEnd?: () => void;
}) {
    const navigate = useNavigate();
    const me = useMe();
    const departments = useDepartments();
    const programLanguages = useProgramLanguages();
    const programTypes = useProgramTypes();
    const users = useUsers();
    const [language, setLanguage] = useState('');
    const [languageError, setLanguageError] = useState(false);
    const [departmentError, setDepartmentError] = useState(false);
    const [requestedBy, setRequestedBy] = useState(me.Email);
    const [departmentId, setDepartmentId] = useState(me.DepartmentId);
    const initialLeadEmail =
        departments.find((department) => department.Id === me.DepartmentId)?.LeadEmail || '';
    const [leadEmail, setLeadEmail] = useState(initialLeadEmail);
    const [programType, setProgramType] = useState(OTHER_PROGRAM_TYPE);
    const formData = useRef<FormData | null>(null);
    const leadEmailForDepartment = (id: string) =>
        departments.find((department) => department.Id === id)?.LeadEmail || '';
    const selectDepartment = (id: string) => {
        setDepartmentId(id);
        setDepartmentError(false);
        setLeadEmail(leadEmailForDepartment(id));
    };
    const selectRequester = (email: string) => {
        setRequestedBy(email);
        const requester = users.find((user) => user.Email === email);
        if (requester) selectDepartment(requester.DepartmentId);
    };
    const { mutateAsync: createRecord } = useCreate();
    const save = useSave(
        async (): Promise<{ Id: string }> => {
            const d =
                formData.current ||
                new FormData(document.getElementById('request-form') as HTMLFormElement);
            const name = String(d.get('name') || '');
            if (kind === 'inventory') {
                const created = await createRecord({
                    resource: 'inventory-requests',
                    values: {
                        name,
                        userId: requestedBy,
                        startDate: String(d.get('startDate')),
                        endDate: String(d.get('endDate')),
                        items: [],
                        imageId: '',
                        departmentId,
                        leadEmail: String(d.get('leadEmail') || leadEmail),
                        participants: '',
                    },
                });
                return created.data as unknown as { Id: string };
            }
            const created = await createRecord({
                resource: 'program-requests',
                values: {
                    name,
                    language: String(d.get('language') || ''),
                    type: programType,
                    userId: requestedBy,
                    placeId: '',
                    sessions: [],
                    departmentId,
                    leadEmail: String(d.get('leadEmail') || ''),
                    participants: '',
                },
            });
            return created.data as unknown as { Id: string };
        },
        undefined,
        false,
    );
    return (
        <form
            id="request-form"
            className="grid gap-3"
            noValidate
            onSubmit={async (e) => {
                e.preventDefault();
                save.clearError();
                const form = e.currentTarget;
                if (!departmentId) {
                    setDepartmentError(true);
                    return;
                }
                if (!form.checkValidity()) {
                    form.reportValidity();
                    return;
                }
                if (kind === 'programs' && !language) {
                    setLanguageError(true);
                    return;
                }
                formData.current = new FormData(form);
                try {
                    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
                    const created = await save.run();
                    if (!created) return;
                    if (onSubmitStart) onSubmitStart();
                    else {
                        setAppLoading(true);
                        onClose();
                    }
                    const id = createRecordDestination(kind, created.Id);
                    navigate(
                        kind === 'programs' ? programRequestPath(id) : inventoryRequestPath(id),
                    );
                    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
                } finally {
                    if (onSubmitEnd) onSubmitEnd();
                    else setAppLoading(false);
                }
            }}>
            <Typography.Text type="secondary" className="text-sm">
                Step 1 of 2.{' '}
                {kind === 'inventory'
                    ? 'You choose the equipment on the next screen.'
                    : 'You add the session dates and times on the next screen. An approver chooses the place.'}
            </Typography.Text>
            {kind !== 'programs' && <TextField name="name" label="Event / Purpose" required />}
            {kind === 'inventory' && (
                <>
                    <TextField
                        name="startDate"
                        label="Start date"
                        type="date"
                        value={toIsoDate(new Date())}
                        required
                    />
                    <TextField
                        name="endDate"
                        label="End date"
                        type="date"
                        value={toIsoDate(addDays(new Date(), 1))}
                        required
                    />
                    {canApprove(me) && (
                        <Field label="Requested by" required>
                            <input type="hidden" name="userId" value={requestedBy} required />
                            <Select
                                value={requestedBy}
                                onChange={selectRequester}
                                className="w-full"
                                showSearch>
                                {withoutArchived(users, (user) => user.Email === requestedBy).map(
                                    (user) => (
                                        <Select.Option key={user.Email} value={user.Email}>
                                            {requesterOptionLabel(user)}
                                        </Select.Option>
                                    ),
                                )}
                            </Select>
                        </Field>
                    )}
                    <Field
                        label="Department"
                        required
                        error={departmentError ? 'Department is required.' : undefined}>
                        <input type="hidden" name="departmentId" value={departmentId} required />
                        <Select
                            value={departmentId}
                            onChange={selectDepartment}
                            className="w-full"
                            showSearch>
                            {withoutArchived(
                                departments,
                                (department) => department.Id === departmentId,
                            ).map((department) => (
                                <Select.Option key={department.Id} value={department.Id}>
                                    {department.Name}
                                </Select.Option>
                            ))}
                        </Select>
                    </Field>
                    <TextField
                        name="leadEmail"
                        label="Lead email"
                        type="email"
                        value={leadEmail}
                        required
                        onChange={(event) => setLeadEmail(event.target.value)}
                    />
                </>
            )}
            {kind === 'programs' && (
                <>
                    <Field label="Language" required>
                        <input type="hidden" name="language" value={language} required />
                        <Select
                            value={language || undefined}
                            onChange={(value) => {
                                setLanguage(value);
                                setLanguageError(false);
                            }}
                            className="w-full"
                            placeholder="Select language">
                            {withoutArchived(programLanguages).map((language) => (
                                <Select.Option key={language.Name} value={language.Name}>
                                    {language.Name}
                                </Select.Option>
                            ))}
                        </Select>
                        {languageError && (
                            <Typography.Text type="danger">Language is required.</Typography.Text>
                        )}
                    </Field>
                    <Field label="Type" required>
                        <input type="hidden" name="type" value={programType} />
                        <Select value={programType} onChange={setProgramType} className="w-full">
                            {programTypeOptions(programTypes).map((type) => (
                                <Select.Option key={type} value={type}>
                                    {type}
                                </Select.Option>
                            ))}
                        </Select>
                    </Field>
                    <TextField
                        name="name"
                        label="Program title"
                        required={programType === OTHER_PROGRAM_TYPE}
                    />
                    {canApprove(me) && (
                        <Field label="Requested by" required>
                            <input type="hidden" name="userId" value={requestedBy} required />
                            <Select
                                value={requestedBy}
                                onChange={selectRequester}
                                className="w-full"
                                showSearch>
                                {withoutArchived(users, (user) => user.Email === requestedBy).map(
                                    (user) => (
                                        <Select.Option key={user.Email} value={user.Email}>
                                            {requesterOptionLabel(user)}
                                        </Select.Option>
                                    ),
                                )}
                            </Select>
                        </Field>
                    )}
                    <Field
                        label="Department"
                        required
                        error={departmentError ? 'Department is required.' : undefined}>
                        <input type="hidden" name="departmentId" value={departmentId} required />
                        <Select
                            value={departmentId}
                            onChange={selectDepartment}
                            className="w-full"
                            showSearch>
                            {withoutArchived(
                                departments,
                                (department) => department.Id === departmentId,
                            ).map((department) => (
                                <Select.Option key={department.Id} value={department.Id}>
                                    {department.Name}
                                </Select.Option>
                            ))}
                        </Select>
                    </Field>
                    <TextField
                        name="leadEmail"
                        label="Lead email"
                        type="email"
                        value={leadEmail}
                        required
                        onChange={(event) => setLeadEmail(event.target.value)}
                    />
                </>
            )}
            <div>
                <SaveFooter
                    label={kind === 'inventory' ? 'Next: add equipment' : 'Next: add sessions'}
                    busy={save.busy}
                    errorMessage={save.errorMessage}
                />
            </div>
        </form>
    );
}
