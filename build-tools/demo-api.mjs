// The demo's stand-in for the Edge Function: answers the operations of the `Api`
// interface (shared/types.d.ts) from the invented data in demo-data.mjs.
// demo-api.test.mjs checks that every read is here and returns the right fields.
import { ONGOING_INVENTORY_STATUSES } from '../supabase/functions/_shared/request-policy.ts';
import * as data from './demo-data.mjs';

const PAGE_SIZE = 25;
const includes = (value, q) => String(value).toLowerCase().includes(String(q).toLowerCase());

function page(rows, pageNumber) {
    const start = (pageNumber - 1) * PAGE_SIZE;
    return {
        items: rows.slice(start, start + PAGE_SIZE),
        page: pageNumber,
        pageSize: PAGE_SIZE,
        totalCount: rows.length,
    };
}

function filterRequests(rows, query = {}, searchFields) {
    const { q, statuses, departmentId, requesterEmail } = query;
    return rows.filter(
        (r) =>
            (!q || searchFields.some((f) => includes(r[f], q))) &&
            (!statuses?.length || statuses.includes(r.Status)) &&
            (!departmentId || r.DepartmentId === departmentId) &&
            (!requesterEmail || r.UserId === requesterEmail),
    );
}

function inventoryList(pageNumber, query = {}) {
    const base = filterRequests(data.inventoryRequests, { ...query, statuses: [] }, [
        'Name',
        'userName',
    ]);
    const statusCounts = {};
    for (const r of base) statusCounts[r.Status] = (statusCounts[r.Status] || 0) + 1;
    const rows = filterRequests(base, query, []).filter(
        (r) =>
            (!query.inventoryTypeId ||
                r.items.some((i) => i.InventoryTypeId === query.inventoryTypeId)) &&
            (!query.labelId || r.items.some((i) => i.labels.some((l) => l.Id === query.labelId))),
    );
    rows.sort((a, b) => b.DisplayId - a.DisplayId);
    return { ...page(rows, pageNumber), statusCounts };
}

function programList(pageNumber, query = {}) {
    const rows = filterRequests(data.programRequests, query, ['Name', 'userName']).filter(
        (r) => !query.placeId || r.PlaceId === query.placeId,
    );
    rows.sort((a, b) => a.sessionStart.localeCompare(b.sessionStart));
    return page(rows, pageNumber);
}

// The home screen's data only (DashboardPayload): reference data has its own
// operations below. Mirrors the real dashboard: the requests that need attention
// with their true totals, and the newest comments of each kind.
const byNewest = (a, b) => String(b.Timestamp).localeCompare(String(a.Timestamp));

function dashboard() {
    const pick = (row, keys) => Object.fromEntries(keys.map((key) => [key, row[key]]));
    const pending = data.programRequests.filter((r) => ['draft', 'submitted'].includes(r.Status));
    const ongoing = data.inventoryRequests.filter((r) =>
        ONGOING_INVENTORY_STATUSES.includes(r.Status),
    );
    const recent = (kind, rows) =>
        rows
            .flatMap((request) =>
                request.comments
                    .filter((comment) => comment.Kind === 'comment')
                    .map((comment) => ({
                        kind,
                        request: pick(request, ['Id', 'DisplayId', 'Name']),
                        comment,
                    })),
            )
            .sort((a, b) => byNewest(a.comment, b.comment))
            .slice(0, 20);
    return {
        upcomingRosters: data.rosters,
        pendingProgramRequests: pending.map((r) =>
            pick(r, [
                'Id',
                'DisplayId',
                'Name',
                'Status',
                'userName',
                'sessionStart',
                'sessionEnd',
            ]),
        ),
        pendingProgramCount: pending.length,
        ongoingInventoryRequests: ongoing.map((r) =>
            pick(r, ['Id', 'DisplayId', 'Name', 'Status', 'userName', 'StartDate', 'EndDate']),
        ),
        ongoingInventoryCount: ongoing.length,
        recentComments: [
            ...recent('programs', data.programRequests),
            ...recent('inventory', data.inventoryRequests),
        ],
    };
}

export const reads = {
    whoAmI: () => data.me,
    getDashboard: dashboard,
    listUsers: () => data.users,
    listDepartments: () => data.departments,
    listPlaces: () => data.places,
    listInventoryBrands: () => data.inventoryBrands,
    listInventoryPlaces: () => data.inventoryPlaces,
    listInventoryTypes: () => data.inventoryTypes,
    listBlocks: () => data.blocks,
    getHomeContent: () => data.homeContent,
    getSettings: () => ({
        guidelines: data.homeContent.Guidelines,
        shiftTypes: data.shiftTypes,
        programTypes: data.programTypes,
        programLanguages: data.programLanguages,
        sessionTypes: data.sessionTypes,
    }),
    listAllowedEmailDomains: () => data.allowedEmailDomains,
    listEmailCcAddresses: () => data.emailCcAddresses,
    listTrash: () => data.trash,
    listRosters: (p = 1) => page(data.rosters, p),
    listInventoryRequests: inventoryList,
    getInventoryRequest: (id) => data.inventoryRequests.find((r) => r.Id === id),
    listProgramRequests: programList,
    getProgramRequest: (id) => data.programRequests.find((r) => r.Id === id),
    getAvailablePlaces: () => data.places,
    getCalendarMonth: () => ({
        places: data.places,
        programs: data.programRequests.filter((r) => r.Status === 'approved'),
    }),
};

// The only writes the demo accepts: new requests and their edits (which is how
// sessions and equipment are added), workflow actions (approve, issue, ...),
// comments and the hidden views. They change the in-memory data, so a demo can
// take a request from empty to approved; everything resets when the server
// restarts.
const ACTION_STATUS = {
    submit: 'submitted',
    approve: 'approved',
    reject: 'rejected',
    issue: 'issued',
    cancel: 'cancelled',
    close: 'closed',
    revise: 'draft',
    unapprove: 'submitted',
    reopen: 'draft',
};

function addComment(request, Message, event) {
    const comment = {
        Id: `${request.Id}-c${request.comments.length + 1}`,
        Timestamp: new Date().toISOString(),
        RequestId: request.Id,
        UserId: data.me.Email,
        Message,
        Kind: event?.Kind ?? 'comment',
        Data: event?.Data ?? null,
        userName: data.me.Name,
    };
    request.comments.push(comment);
    return comment;
}

function performAction(rows) {
    return (requestId, action, note) => {
        const request = rows.find((r) => r.Id === requestId);
        const status = ACTION_STATUS[action];
        if (!request || !status) return undefined;
        const from = request.Status;
        request.Status = status;
        adjustStock(request, from, status);
        addComment(request, note || `Status changed to ${status}.`, {
            Kind: 'status',
            Data: { from, to: status, action, note: note || null },
        });
        return status;
    };
}

// Issued equipment is out of stock until the request is closed or cancelled.
function adjustStock(request, from, to) {
    const taken = Number(to === 'issued') - Number(from === 'issued');
    if (!taken) return;
    for (const item of request.items ?? []) {
        const type = data.inventoryTypes.find((t) => t.Id === item.InventoryTypeId);
        if (type) {
            type.availableQuantity = Math.max(0, type.availableQuantity - taken * item.Quantity);
        }
    }
}

const nameOf = (rows, id) => rows.find((row) => row.Id === id)?.Name ?? '';

// The fields both kinds of request take from the app's form.
function requestFields(input) {
    return {
        Name: input.name,
        UserId: input.userId,
        userName: data.users.find((u) => u.Email === input.userId)?.Name ?? input.userId,
        DepartmentId: input.departmentId,
        departmentName: nameOf(data.departments, input.departmentId),
        LeadEmail: input.leadEmail,
    };
}

function inventoryFields(input) {
    return {
        ...requestFields(input),
        StartDate: input.startDate,
        EndDate: input.endDate,
        items: input.items.map((item) => {
            const type = data.inventoryTypes.find((t) => t.Id === item.inventoryTypeId);
            return {
                InventoryTypeId: item.inventoryTypeId,
                Quantity: item.quantity,
                Condition: item.condition ?? '',
                itemName: type ? `${type.Brand} ${type.Name}` : '',
                labels: (type?.labels ?? []).filter((l) => item.labelIds?.includes(l.Id)),
            };
        }),
    };
}

function programFields(input) {
    const sessions = input.sessions.map((session) => ({
        Name: session.name,
        Type: session.type,
        StartDateTime: session.startDateTime,
        EndDateTime: session.endDateTime,
    }));
    return {
        ...requestFields(input),
        Language: input.language,
        Type: input.type,
        PlaceId: input.placeId,
        placeName: nameOf(data.places, input.placeId),
        sessions,
        sessionStart: sessions.map((s) => s.StartDateTime).sort()[0] ?? '',
        sessionEnd:
            sessions
                .map((s) => s.EndDateTime)
                .sort()
                .at(-1) ?? '',
    };
}

function createRequest(rows, idPrefix, fields) {
    const number = Math.max(0, ...rows.map((r) => r.DisplayId)) + 1;
    const request = {
        Id: `${idPrefix}-${number}`,
        DisplayId: number,
        Status: 'draft',
        participants: [],
        comments: [],
        ...fields,
    };
    rows.push(request);
    return request;
}

function updateRequest(rows, id, fields) {
    const request = rows.find((r) => r.Id === id);
    return request && Object.assign(request, fields);
}

export const writes = {
    createInventoryRequest: (input) =>
        createRequest(data.inventoryRequests, 'ir', {
            ...inventoryFields(input),
            ImageId: input.imageId,
        }),
    updateInventoryRequest: (id, input) =>
        updateRequest(data.inventoryRequests, id, {
            ...inventoryFields(input),
            ...(input.imageId === undefined ? {} : { ImageId: input.imageId }),
        }),
    createProgramRequest: (input) =>
        createRequest(data.programRequests, 'pr', programFields(input)),
    updateProgramRequest: (id, input) =>
        updateRequest(data.programRequests, id, programFields(input)),
    performProgramRequestAction: performAction(data.programRequests),
    performInventoryRequestAction: performAction(data.inventoryRequests),
    updateHomeContent: (input) => {
        if (typeof input.emailSenderName === 'string') {
            data.homeContent.EmailSenderName = input.emailSenderName;
        }
        if (Array.isArray(input.hiddenViews)) data.homeContent.HiddenViews = input.hiddenViews;
        if (Array.isArray(input.viewOrder)) data.homeContent.ViewOrder = input.viewOrder;
        return data.homeContent;
    },
    addComment: (requestId, message) => {
        const request = [...data.programRequests, ...data.inventoryRequests].find(
            (r) => r.Id === requestId,
        );
        return request ? addComment(request, message) : undefined;
    },
};

export function handleOperation(name, args) {
    const operation = reads[name] ?? writes[name];
    if (operation) {
        const result = operation(...args);
        if (result === undefined) return { status: 404, body: { error: 'Not found.' } };
        return { status: 200, body: result };
    }
    return {
        status: 403,
        body: { error: 'This is a demo: only requests and comments can be changed.' },
    };
}
