import { useState } from 'react';
import { Button, type ButtonProps } from '../ui/kit';
import { Icon } from '../ui/icons';
import { ActionConfirmation } from './action-confirmation';

// The archive / unarchive button of an item, with its confirmation. Archive is
// grey and unarchive green (the tones of ActionConfirmation's 'archive' and
// 'unarchive'), so neither is mistaken for the blue edit button or the red
// delete one.
export function ArchiveButton({
    archived,
    subject,
    archiveDescription,
    unarchiveDescription,
    onConfirm,
    ...buttonProps
}: {
    archived: boolean;
    // What is being archived, for the labels: "user", "department", "Projector".
    subject: string;
    archiveDescription: string;
    unarchiveDescription: string;
    // Runs the change and handles its own errors.
    onConfirm: (archive: boolean) => Promise<void>;
} & Omit<ButtonProps, 'onClick' | 'icon' | 'tone' | 'aria-label' | 'title'>) {
    const [asking, setAsking] = useState(false);
    const action = archived ? 'unarchive' : 'archive';
    const label = `${archived ? 'Unarchive' : 'Archive'} ${subject}`;
    return (
        <>
            <Button
                {...buttonProps}
                tone={archived ? 'green' : 'default'}
                icon={<Icon name={archived ? 'history' : 'inbox'} />}
                onClick={() => setAsking(true)}
                aria-label={label}
                title={label}
            />
            {asking && (
                <ActionConfirmation
                    action={action}
                    description={archived ? unarchiveDescription : archiveDescription}
                    onCancel={() => setAsking(false)}
                    onConfirm={async () => {
                        await onConfirm(!archived);
                        setAsking(false);
                    }}
                />
            )}
        </>
    );
}
