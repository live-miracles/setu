import type { ReactNode } from 'react';
import { Tag } from '../ui/kit';
import { Icon } from '../ui/icons';
import { Avatar } from './avatar';
import { RecordList, RecordRow } from './record-list';
import { roleLabel } from './styles';
import { useDepartments } from './reference';

export function UserList({ children }: { children: ReactNode }) {
    return (
        <RecordList
            columns={['Name', 'Department', 'Phone', 'WhatsApp', 'Role']}
            template="minmax(0,2.2fr) minmax(0,1.1fr) minmax(0,1.2fr) minmax(0,1.2fr) 12rem">
            {children}
        </RecordList>
    );
}

export function UserBlock({
    user,
    href,
    onClick,
    selected,
}: {
    user: UserDTO;
    href?: string;
    onClick?: () => void;
    selected?: boolean;
}) {
    const department = useDepartments().find((item) => item.Id === user.DepartmentId);
    return (
        <RecordRow
            href={href}
            onClick={onClick}
            selected={selected}
            leading={<Avatar name={user.Name} email={user.Email} />}
            title={user.Name}
            subtitle={user.Email}
            details={[
                department?.ShortName || user.departmentName,
                user.Phone && (
                    <>
                        <Icon name="phone" className="mr-1 text-steel" />
                        {user.Phone}
                    </>
                ),
                user.Whatsapp && (
                    <>
                        <Icon name="whatsapp" className="mr-1 text-steel" />
                        {user.Whatsapp}
                    </>
                ),
            ]}
            status={
                <>
                    {/* Only the roles that can change other people's work stand out. */}
                    <Tag
                        color={
                            user.Role === 'admin'
                                ? 'purple'
                                : user.Role === 'approver'
                                  ? 'blue'
                                  : 'default'
                        }>
                        {roleLabel(user.Role)}
                    </Tag>
                    {user.Archived && <Tag>Archived</Tag>}
                    {user.SignInBlocked && !user.Archived && <Tag color="gold">No sign-in yet</Tag>}
                </>
            }
        />
    );
}
