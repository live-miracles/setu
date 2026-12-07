import {
    buildDuplicateProgramInput,
    canRescheduleProgram,
    getLocalDateFromSession,
    removeSession,
    shiftProgramSessions,
    submitBlockedByNoSessions,
    upsertSession,
} from './program-actions';
import { instantToLocalInput, localInputToInstant } from './date';
import { canWrite, getInventoryRequestActions, getProgramRequestActions } from '../workflows';

function assert(condition: boolean, message: string): void {
    if (!condition) throw new Error(message);
}

const request = (overrides: Partial<ProgramRequestDTO> = {}): ProgramRequestDTO =>
    ({
        Id: 'program-1',
        DisplayId: 1,
        Name: 'Orientation',
        Language: 'English',
        Type: 'Workshop',
        UserId: 'owner@example.com',
        Status: 'submitted',
        PlaceId: 'room-1',
        DepartmentId: 'dept-1',
        LeadEmail: 'lead@example.com',
        userName: 'Owner',
        placeName: 'Room 1',
        departmentName: 'Operations',
        participants: ['guest@example.com'],
        sessions: [
            {
                Name: 'Welcome',
                Type: 'Talk',
                StartDateTime: '2026-08-10T09:00',
                EndDateTime: '2026-08-10T10:30',
            },
            {
                Name: 'Practice',
                Type: 'Lab',
                StartDateTime: '2026-08-12T13:15',
                EndDateTime: '2026-08-12T15:00',
            },
        ],
        comments: [],
        ...overrides,
    }) as ProgramRequestDTO;

const user = (role: UserRole, email = 'owner@example.com'): UserDTO =>
    ({ Email: email, Name: 'User', Role: role, DepartmentId: 'dept-1' }) as UserDTO;

export function runProgramActionAssertions(): void {
    const source = request();
    // Submitting needs at least one session; other actions are not held back.
    assert(
        submitBlockedByNoSessions('submit', []),
        'a program with no sessions cannot be submitted',
    );
    assert(
        !submitBlockedByNoSessions('submit', source.sessions),
        'a program with sessions can be submitted',
    );
    assert(!submitBlockedByNoSessions('cancel', []), 'only submitting needs sessions');
    const duplicate = buildDuplicateProgramInput(source, 'current@example.com');
    assert(duplicate.name === source.Name, 'duplicate should copy the program title');
    assert(duplicate.language === source.Language, 'duplicate should copy the language');
    assert(duplicate.type === source.Type, 'duplicate should copy the type');
    assert(duplicate.userId === 'current@example.com', 'duplicate should use current requester');
    assert(duplicate.placeId === '', 'duplicate should leave place blank');
    assert(duplicate.departmentId === source.DepartmentId, 'duplicate should copy department');
    assert(duplicate.leadEmail === source.LeadEmail, 'duplicate should copy lead email');
    assert(duplicate.participants === 'guest@example.com', 'duplicate should copy participants');
    assert(duplicate.sessions.length === source.sessions.length, 'duplicate should copy sessions');
    assert(
        duplicate.sessions[0].startDateTime === source.sessions[0].StartDateTime,
        'duplicate should copy session dates',
    );

    const dashboardRecord = request({ sessions: [] });
    const duplicateFromDetail = buildDuplicateProgramInput(
        dashboardRecord,
        'current@example.com',
        source.sessions,
    );
    assert(
        duplicateFromDetail.sessions.length === source.sessions.length,
        'duplicate should use sessions loaded by the detail screen',
    );

    assert(
        canRescheduleProgram(source, user('admin')),
        'admins should always be able to reschedule',
    );
    assert(
        canRescheduleProgram(source, user('approver')),
        'approvers should always be able to reschedule',
    );
    assert(
        !canRescheduleProgram(source, user('user')),
        'users should not reschedule submitted requests',
    );
    assert(
        canRescheduleProgram({ ...source, Status: 'draft' }, user('user')),
        'owners should reschedule their drafts',
    );
    assert(
        canRescheduleProgram(
            { ...source, Status: 'draft', participants: [], UserId: 'OWNER@EXAMPLE.COM' },
            user('user', 'owner@example.com'),
        ),
        'requesters should be able to act when no participants are provided',
    );
    assert(
        canRescheduleProgram(
            { ...source, Status: 'draft', UserId: 'other@example.com' },
            user('user', 'guest@example.com'),
        ),
        'participants should reschedule drafts they can edit',
    );
    assert(
        !canRescheduleProgram({ ...source, Status: 'draft' }, user('user', 'other@example.com')),
        'non-owners should not reschedule another users draft',
    );

    assert(
        getProgramRequestActions({ ...source, Status: 'draft' }, user('admin')).join(',') ===
            'submit',
        'admins should only see submit for draft programs; a draft is deleted, not cancelled',
    );
    assert(
        getProgramRequestActions({ ...source, Status: 'submitted' }, user('approver')).join(',') ===
            'approve,reject,cancel',
        'approvers should see every valid action for submitted programs',
    );
    assert(
        getProgramRequestActions(
            { ...source, Status: 'submitted', PlaceId: '', placeName: '' },
            user('approver'),
        ).join(',') === 'approve,reject,cancel',
        'approvers should see approve for submitted programs even without an assigned place; the backend rejects the attempt',
    );
    assert(
        getProgramRequestActions(
            { ...source, Status: 'draft' },
            user('user', 'other@example.com'),
        ).join(',') === '',
        'users should not see actions for another users draft',
    );
    assert(
        getProgramRequestActions(
            { ...source, Status: 'draft', participants: [], UserId: 'OWNER@EXAMPLE.COM' },
            user('user', 'owner@example.com'),
        ).join(',') === 'submit',
        'requesters should see submit when participants are empty',
    );
    assert(
        getProgramRequestActions({ ...source, Status: 'approved' }, user('approver')).includes(
            'cancel',
        ),
        'approvers should see cancel even when the backend may reject a past program',
    );
    assert(
        getProgramRequestActions(
            {
                ...source,
                Status: 'approved',
                sessions: [
                    {
                        ...source.sessions[0],
                        StartDateTime: '2099-08-10T09:00',
                        EndDateTime: '2099-08-10T10:30',
                    },
                ],
            },
            user('approver'),
        ).includes('cancel'),
        'approvers should cancel approved programs with a future session',
    );

    assert(
        getProgramRequestActions({ ...source, Status: 'approved' }, user('approver')).join(',') ===
            'cancel,unapprove',
        'approvers should be able to withdraw an approval',
    );
    assert(
        getProgramRequestActions({ ...source, Status: 'cancelled' }, user('admin')).join(',') ===
            'reopen',
        'admins should be able to reopen a cancelled program',
    );
    for (const status of ['approved', 'cancelled'] as const) {
        assert(
            getProgramRequestActions(
                { ...source, Status: status },
                user('user', 'owner@example.com'),
            ).join(',') === '',
            `requesters should not reverse ${status} programs`,
        );
        assert(
            getProgramRequestActions({ ...source, Status: status }, user('viewer')).join(',') ===
                '',
            `viewers should not reverse ${status} programs`,
        );
    }

    assert(
        getLocalDateFromSession(source.sessions[0].StartDateTime) === '2026-08-10',
        'first session date should use the local calendar date',
    );
    const shifted = shiftProgramSessions(source.sessions, '2026-08-13');
    assert(
        shifted[0].StartDateTime === '2026-08-13T09:00' &&
            shifted[0].EndDateTime === '2026-08-13T10:30',
        'reschedule should shift the first session forward and preserve its time',
    );
    assert(
        shifted[1].StartDateTime === '2026-08-15T13:15' &&
            shifted[1].EndDateTime === '2026-08-15T15:00',
        'reschedule should shift every session forward',
    );
    const shiftedBack = shiftProgramSessions(source.sessions, '2026-08-07');
    assert(
        shiftedBack[0].StartDateTime === '2026-08-07T09:00',
        'reschedule should shift sessions backward',
    );
    const unchanged = shiftProgramSessions(source.sessions, '2026-08-10');
    assert(
        unchanged[0].StartDateTime === source.sessions[0].StartDateTime &&
            unchanged[1].EndDateTime === source.sessions[1].EndDateTime,
        'same first-session date should leave sessions unchanged',
    );

    // Stored instants and the datetime-local editor must agree in any time zone.
    const localEvening = new Date(2030, 0, 1, 18, 30);
    assert(
        instantToLocalInput(localEvening.toISOString()) === '2030-01-01T18:30',
        'the editor shows a stored instant in local time',
    );
    assert(
        localInputToInstant('2030-01-01T18:30') === localEvening.toISOString(),
        'the editor value is saved as the same instant',
    );
    assert(
        getLocalDateFromSession(new Date(2030, 0, 1, 0, 0).toISOString()) === '2030-01-01',
        'a local-midnight session keeps its local date',
    );

    // Adding, replacing and removing sessions return new lists.
    const extra = { ...source.sessions[0], Name: 'Extra' };
    assert(upsertSession(source.sessions, null, extra).length === 3, 'a session is added');
    const replaced = upsertSession(source.sessions, 0, extra);
    assert(
        replaced.length === 2 && replaced[0].Name === 'Extra' && replaced[1] === source.sessions[1],
        'a session is replaced in place',
    );
    const remaining = removeSession(source.sessions, source.sessions[0], 0)!;
    assert(remaining.length === 1 && remaining[0].Name === 'Practice', 'a session is removed');
    assert(
        removeSession(remaining, source.sessions[0], 0) === null,
        'a repeated delete does not remove the session that moved into its place',
    );
    assert(source.sessions.length === 2, 'the original sessions are not changed');

    // Viewer is read-only: no actions even on a request they own.
    const viewer = { Role: 'viewer', Email: 'owner@example.com' } as UserDTO;
    assert(!canWrite(viewer), 'viewers cannot write');
    assert(
        getProgramRequestActions(request({ Status: 'draft' }), viewer).length === 0,
        'a viewer owner gets no program actions',
    );
    assert(
        getInventoryRequestActions(
            {
                Status: 'draft',
                UserId: 'owner@example.com',
                participants: [],
            } as unknown as InventoryRequestDTO,
            viewer,
        ).length === 0,
        'a viewer owner gets no inventory actions',
    );
}
