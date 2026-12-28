import { Tag, Typography } from '../ui/kit';
import { Icon } from '../ui/icons';
import { roleLabel } from './styles';
import { BlockCard } from './block-card';
import { useDepartments } from './reference';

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
    const departmentName = department?.ShortName || user.departmentName;
    return (
        <BlockCard className="user-card" href={href} onClick={onClick} selected={selected}>
            <div className="user-card-heading">
                <div className="user-card-identity">
                    <Typography.Text strong className="text-[15px]">
                        {user.Name}
                    </Typography.Text>
                    <Typography.Text type="secondary">
                        {user.Email}
                        {departmentName && <> · {departmentName}</>}
                    </Typography.Text>
                </div>
                <div className="flex items-center gap-1.5">
                    {user.Archived && <Tag>Archived</Tag>}
                    {user.SignInBlocked && !user.Archived && <Tag color="gold">No sign-in yet</Tag>}
                    <Tag color="blue">{roleLabel(user.Role)}</Tag>
                </div>
            </div>
            <div className="user-card-contact">
                <span>
                    <Icon name="phone" /> {user.Phone || '—'}
                </span>
                <span>
                    <Icon name="whatsapp" /> {user.Whatsapp || '—'}
                </span>
            </div>
        </BlockCard>
    );
}
