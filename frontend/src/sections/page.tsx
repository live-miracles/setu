import type { ReactNode } from 'react';
import { Typography } from '../ui/kit';

export function Page({
    title,
    headingContent,
    create,
    titleInNav = false,
    className,
    hideHeading = false,
    children,
}: {
    title: string;
    headingContent?: ReactNode;
    // The page's main action; on a phone it floats above the dock.
    create?: ReactNode;
    // The title is the navigation label, which a phone's app header already shows.
    titleInNav?: boolean;
    className?: string;
    hideHeading?: boolean;
    children: ReactNode;
}) {
    return (
        <section className={`app-page${className ? ` ${className}` : ''}`}>
            {!hideHeading && (
                <div className="app-page-heading">
                    <div className={titleInNav ? 'max-md:sr-only' : undefined}>
                        <Typography.Title level={2}>{title}</Typography.Title>
                    </div>
                    {headingContent}
                    {create && <div className="page-create">{create}</div>}
                </div>
            )}
            {children}
        </section>
    );
}
