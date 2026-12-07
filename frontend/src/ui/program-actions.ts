import { getRequestPermissions } from '../workflows';
import { localDateToDayNumber, toIsoDate } from './date';
import { serializeParticipants, toProgramSessionInputs } from './request-fields';

function shiftLocalDateTime(value: string, dayDelta: number): string {
    getLocalDateFromSession(value);
    const match = /^(\d{4})-(\d{2})-(\d{2})(.*)$/.exec(value);
    if (!match) throw new Error('A valid session date is required.');
    const shifted = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    shifted.setDate(shifted.getDate() + dayDelta);
    return toIsoDate(shifted) + match[4];
}

export function buildDuplicateProgramInput(
    request: ProgramRequestDTO,
    currentUserEmail: string,
    sessions = request.sessions,
): CreateProgramRequestInput {
    return {
        name: request.Name,
        language: request.Language,
        type: request.Type,
        userId: currentUserEmail,
        placeId: '',
        sessions: toProgramSessionInputs(sessions),
        departmentId: request.DepartmentId,
        leadEmail: request.LeadEmail,
        participants: serializeParticipants(request.participants),
    };
}

export function canRescheduleProgram(request: ProgramRequestDTO, me: UserDTO): boolean {
    return getRequestPermissions('program', request, me).canEdit;
}

export function getLocalDateFromSession(startDateTime: string): string {
    // The stored instant's own date can differ from the viewer's local date
    // (e.g. 00:00 IST is the previous day in UTC), so read it in local time.
    const parsed = new Date(startDateTime);
    const date = Number.isNaN(parsed.getTime()) ? startDateTime.slice(0, 10) : toIsoDate(parsed);
    localDateToDayNumber(date);
    return date;
}

export function shiftProgramSessions(
    sessions: ProgramSession[],
    targetFirstDate: string,
): ProgramSession[] {
    if (!sessions.length) return [];
    const currentFirstDate = getLocalDateFromSession(sessions[0].StartDateTime);
    const dayDelta =
        (localDateToDayNumber(targetFirstDate) - localDateToDayNumber(currentFirstDate)) /
        (24 * 60 * 60 * 1000);
    return sessions.map((session) => ({
        ...session,
        StartDateTime: shiftLocalDateTime(session.StartDateTime, dayDelta),
        EndDateTime: shiftLocalDateTime(session.EndDateTime, dayDelta),
    }));
}

export const submitNeedsSessionsMessage =
    'Add at least one session (date and time) to this program using "Add session", then submit it.';

// A draft with no sessions cannot be submitted; the screen says so before it
// asks the person to confirm, instead of showing the server's refusal afterwards.
export function submitBlockedByNoSessions(action: string, sessions: ProgramSession[]): boolean {
    return action === 'submit' && sessions.length === 0;
}

// Adds a session (index null) or replaces one.
export function upsertSession(
    sessions: ProgramSession[],
    index: number | null,
    next: ProgramSession,
): ProgramSession[] {
    return index === null
        ? [...sessions, next]
        : sessions.map((session, at) => (at === index ? next : session));
}

function sameSession(a: ProgramSession, b: ProgramSession): boolean {
    return (
        a.Name === b.Name &&
        a.Type === b.Type &&
        a.StartDateTime === b.StartDateTime &&
        a.EndDateTime === b.EndDateTime
    );
}

// Removes the session the person picked (seen at `index` when they picked it)
// from the newest list, or returns null when it is no longer there, so a
// repeated delete cannot remove the session that moved up into its place.
export function removeSession(
    sessions: ProgramSession[],
    picked: ProgramSession,
    index: number,
): ProgramSession[] | null {
    const at =
        sessions[index] && sameSession(sessions[index], picked)
            ? index
            : sessions.findIndex((session) => sameSession(session, picked));
    return at < 0 ? null : sessions.filter((_, position) => position !== at);
}
