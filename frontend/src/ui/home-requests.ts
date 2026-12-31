import { isRequestOverdue } from '../workflows';

export type HomeRequest =
    | { kind: 'programs'; request: DashboardProgramRequest }
    | { kind: 'inventory'; request: DashboardInventoryRequest; overdue: boolean };

export interface HomeRequestGroups {
    // Equipment that is late coming back, then requests waiting for a decision.
    attention: HomeRequest[];
    // Issued equipment that is not late.
    out: HomeRequest[];
    drafts: HomeRequest[];
}

// Compared as text: a day ('2031-06-04') sorts before the times within it.
// A program without sessions has no date yet and goes last.
function dueDate(entry: HomeRequest): string {
    const date =
        entry.kind === 'programs'
            ? entry.request.sessionStart
            : entry.request.Status === 'issued'
              ? entry.request.EndDate
              : entry.request.StartDate;
    return date || '9999';
}

const isOverdue = (entry: HomeRequest) => entry.kind === 'inventory' && entry.overdue;

// The home screen's requests by what they ask of people, soonest first: what
// needs someone to act, what is out, and what is not submitted yet.
export function groupHomeRequests(
    programs: DashboardProgramRequest[],
    inventory: DashboardInventoryRequest[],
): HomeRequestGroups {
    const entries: HomeRequest[] = [
        ...programs.map((request) => ({ kind: 'programs' as const, request })),
        ...inventory.map((request) => ({
            kind: 'inventory' as const,
            request,
            overdue: isRequestOverdue(request),
        })),
    ].sort(
        (a, b) =>
            Number(isOverdue(b)) - Number(isOverdue(a)) || dueDate(a).localeCompare(dueDate(b)),
    );
    return {
        attention: entries.filter(
            (entry) => entry.request.Status === 'submitted' || isOverdue(entry),
        ),
        out: entries.filter((entry) => entry.request.Status === 'issued' && !isOverdue(entry)),
        drafts: entries.filter((entry) => entry.request.Status === 'draft'),
    };
}
