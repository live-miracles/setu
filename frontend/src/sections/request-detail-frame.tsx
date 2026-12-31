import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Space, Tag } from '../ui/kit';
import { Icon } from '../ui/icons';
import { DetailSection } from '../ui/detail-layout';
import { DetailBackButton } from '../ui/master-detail';
import { requestActionTone, requestStatusTagColor } from '../ui/request-status';
import { statusLabel } from '../ui/request-block';
import { departmentPath, userPath } from '../paths';
import { Activity, ParticipantsEditor } from './detail-activity';
import { DetailFields, DetailLayout, DetailLink, WorkflowActions } from './detail-shared';
import { ActionConfirmation } from './action-confirmation';
import type { RequestDetailView } from './use-request-detail';

// The screen both kinds of request share: the heading with its Workflow
// actions, the Details card, the Activity card and the confirmations. Each kind
// brings its own fields and sections (and its own edit form, as `modals`).
export function RequestDetailFrame({
    request,
    detail,
    title,
    fields,
    overdue = false,
    headerExtra,
    interceptAction,
    editDisabled = false,
    modals,
    children,
}: {
    request: InventoryRequestDTO | ProgramRequestDTO;
    detail: RequestDetailView;
    title: string;
    // The kind's own Details rows, between the status and the department.
    fields: Array<[label: string, value: ReactNode]>;
    overdue?: boolean;
    // Buttons between Back and the Workflow actions (Duplicate, Reschedule).
    headerExtra?: ReactNode;
    // Lets a kind handle a Workflow action itself (issuing scans first); return true when it did.
    interceptAction?: (action: string) => boolean;
    editDisabled?: boolean;
    // The kind's own sections, between Details and Activity.
    children: ReactNode;
    // The kind's edit form and other overlays.
    modals?: ReactNode;
}) {
    const navigate = useNavigate();
    const { kind, approver, permissions } = detail;
    // Submit sits at the bottom of the request, after what has to be added to it,
    // not with the other actions in the heading.
    const canSubmit = permissions.actions.includes('submit');
    const actions = permissions.actions.filter((action) => action !== 'submit');
    const act = (action: string) => {
        if (!interceptAction?.(action)) detail.workflow.ask(action);
    };
    return (
        <DetailLayout
            title={title}
            action={
                <Space wrap>
                    <DetailBackButton
                        label={kind.listLabel}
                        onClick={() => navigate(kind.listPath, { replace: true })}
                    />
                    {headerExtra}
                    {actions.length > 0 && <WorkflowActions actions={actions} onAction={act} />}
                    {permissions.canDelete && (
                        <Button
                            type="primary"
                            danger
                            icon={<Icon name="trash" />}
                            onClick={detail.remove.ask}
                            aria-label={`Delete ${kind.noun}`}
                            title={`Delete ${kind.noun}`}
                        />
                    )}
                </Space>
            }>
            {canSubmit && (
                <DetailSection span="full">
                    <p
                        role="note"
                        className="m-0 rounded-lg border border-accent/30 bg-accent/5 px-4 py-3 text-sm">
                        <strong>Not sent yet.</strong> Add all the {kind.contents} you need below,
                        then press “Submit request” at the bottom.
                    </p>
                </DetailSection>
            )}
            <DetailSection
                title="Details"
                action={
                    permissions.canEdit && (
                        <Button
                            type="primary"
                            icon={<Icon name="edit" />}
                            disabled={editDisabled}
                            onClick={detail.form.open}
                            aria-label={`Edit ${kind.noun}`}
                            title={`Edit ${kind.noun}`}
                        />
                    )
                }>
                <DetailFields
                    fields={[
                        ['Request number', `${kind.numberPrefix}-${request.DisplayId}`],
                        [
                            'Status',
                            <Tag
                                dot
                                color={requestStatusTagColor(request.Status, overdue)}
                                key="status">
                                {statusLabel(request.Status)}
                            </Tag>,
                        ],
                        ...fields,
                        [
                            'Department',
                            request.DepartmentId ? (
                                <DetailLink
                                    to={departmentPath(request.DepartmentId)}
                                    enabled={approver}>
                                    {request.departmentName}
                                </DetailLink>
                            ) : (
                                'None'
                            ),
                        ],
                        ['Lead email', request.LeadEmail],
                        [
                            'Requested by',
                            request.UserId ? (
                                <DetailLink to={userPath(request.UserId)} enabled={approver}>
                                    {request.userName || 'Unknown'}
                                </DetailLink>
                            ) : (
                                'Unknown'
                            ),
                        ],
                        [
                            'Participants',
                            <ParticipantsEditor
                                participants={request.participants}
                                editable={permissions.canCollaborate}
                                onSave={detail.saveParticipants}
                            />,
                        ],
                    ]}
                />
            </DetailSection>
            {children}
            {canSubmit && (
                <DetailSection span="full">
                    <div className="submit-request grid gap-2">
                        <p className="m-0 text-sm">
                            Added all your {kind.contents}? The request is sent only when you submit
                            it.
                        </p>
                        <Button
                            type="primary"
                            className="min-h-11"
                            tone={requestActionTone('submit')}
                            onClick={() => act('submit')}
                            block>
                            Submit request
                        </Button>
                    </div>
                </DetailSection>
            )}
            <DetailSection className="activity-detail-section">
                <Activity requestId={request.Id} initialComments={request.comments} />
            </DetailSection>
            {detail.workflow.pending && (
                <ActionConfirmation
                    action={detail.workflow.pending}
                    onCancel={detail.workflow.cancel}
                    onConfirm={detail.workflow.confirm}
                />
            )}
            {detail.remove.pending && (
                <ActionConfirmation
                    action="delete"
                    description={`Are you sure you want to delete this ${kind.deleteSubject}? An administrator can restore it from the Trash page for 30 days.`}
                    onCancel={detail.remove.cancel}
                    onConfirm={detail.remove.confirm}
                />
            )}
            {modals}
        </DetailLayout>
    );
}
