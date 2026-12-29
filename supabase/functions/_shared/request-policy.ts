// The single owner of "who may do what to a request, in which status".
//
// Pure and dependency-free on purpose: the edge function, the React app and the
// tests all import this one file, so the rules cannot drift between them. It is
// a policy, not an executor — the atomic transitions still happen in the
// perform_*_request_action_tx SQL functions, which remain the authority; the
// parity test in build-tools/request-policy.test.mjs keeps the two aligned.
//
// "Party" means the requester, one of the request's participants, or its lead
// (the lead email). Callers decide how to tell (profile ids and emails on the
// server, emails in the browser) and use isRequestParty to compare them.

export type RequestKind = 'inventory' | 'program';
export type RequestRole = 'admin' | 'approver' | 'user' | 'viewer';

export interface RequestPolicyInput {
    status: string;
    isParty: boolean;
    role: string;
}

// Every action a request kind knows, in the order the UI offers them.
const ACTIONS: Record<RequestKind, readonly string[]> = {
    // No approve step: a submitted request is rejected or issued.
    inventory: ['submit', 'reject', 'issue', 'close', 'cancel', 'revise', 'reopen'],
    // No issue/close step: a program request only ever moves draft -> submitted
    // -> approved/rejected, with cancellation before a final decision.
    program: ['submit', 'approve', 'reject', 'cancel', 'revise', 'unapprove', 'reopen'],
};

const TRANSITIONS: Record<RequestKind, Record<string, readonly string[]>> = {
    inventory: {
        draft: ['submit'],
        submitted: ['issue', 'reject', 'cancel'],
        rejected: ['revise', 'close'],
        issued: ['close'],
        cancelled: ['reopen', 'close'],
        closed: [],
    },
    program: {
        draft: ['submit'],
        submitted: ['approve', 'reject', 'cancel'],
        approved: ['cancel', 'unapprove'],
        rejected: ['revise'],
        cancelled: ['reopen'],
    },
};

// A rejected program request has no close step, so deleting it is how it is
// disposed of; an inventory request is closed instead.
const DELETABLE_STATUSES: Record<RequestKind, readonly string[]> = {
    inventory: ['draft', 'cancelled'],
    program: ['draft', 'cancelled', 'rejected'],
};

// Inventory requests still in play: shown on the home dashboard, as opposed to
// the closed, rejected or cancelled history.
export const ONGOING_INVENTORY_STATUSES: readonly string[] = ['draft', 'submitted', 'issued'];

export function isAdminRole(role: string): boolean {
    return role === 'admin';
}

export function isApproverRole(role: string): boolean {
    return role === 'admin' || role === 'approver';
}

// The roster is for staff: admins, approvers and viewers. Ordinary users do
// not see it.
export function canViewRosterRole(role: string): boolean {
    return role !== 'user';
}

// Viewer is the organization-wide read-only role.
export function canWriteRole(role: string): boolean {
    return role !== 'viewer';
}

export function normalizeIdentity(value: string): string {
    return value.trim().toLowerCase();
}

export function isRequestParty(
    actor: string,
    requester: string,
    participants: readonly string[],
): boolean {
    const me = normalizeIdentity(actor);
    return (
        normalizeIdentity(requester) === me ||
        participants.some((participant) => normalizeIdentity(participant) === me)
    );
}

export function canTransition(kind: RequestKind, status: string, action: string): boolean {
    return (TRANSITIONS[kind][status] || []).indexOf(action) !== -1;
}

function mayPerform(action: string, input: RequestPolicyInput): boolean {
    const approver = isApproverRole(input.role);
    // Submit and revise belong to the requester side, and to any approver acting
    // on someone's behalf (approvers may also create requests for other users).
    if (action === 'submit' || action === 'revise') return input.isParty || approver;
    return approver;
}

export function availableActions(kind: RequestKind, input: RequestPolicyInput): string[] {
    if (!canWriteRole(input.role)) return [];
    return ACTIONS[kind].filter(
        (action) => canTransition(kind, input.status, action) && mayPerform(action, input),
    );
}

// Approvers may always edit; a requester or participant only while it is a draft.
export function canEditRequest(input: RequestPolicyInput): boolean {
    if (!canWriteRole(input.role)) return false;
    return isApproverRole(input.role) || (input.isParty && input.status === 'draft');
}

export function canDeleteRequest(kind: RequestKind, input: RequestPolicyInput): boolean {
    if (!canWriteRole(input.role)) return false;
    return (
        (isApproverRole(input.role) || input.isParty) &&
        DELETABLE_STATUSES[kind].indexOf(input.status) !== -1
    );
}

// Adding or replacing a request's image is for approvers and admins only, in any
// status. Anyone who may view the request sees an image once it has one.
export function canEditRequestImage(role: string): boolean {
    return isApproverRole(role);
}

// Participants and comments are open to approvers and parties in any status.
export function canCollaborate(input: { isParty: boolean; role: string }): boolean {
    return canWriteRole(input.role) && (isApproverRole(input.role) || input.isParty);
}
