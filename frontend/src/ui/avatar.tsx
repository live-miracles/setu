import { cx } from './kit';

// Up to two initials from the display name, else the first letter of the email.
function initialsOf(name: string | undefined, email: string | null): string {
    const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
    if (words.length)
        return words
            .slice(0, 2)
            .map((word) => word[0])
            .join('')
            .toUpperCase();
    return (email?.[0] ?? '?').toUpperCase();
}

// A person as a circle with their initials. Decorative: their name is beside it
// or on the control that holds it.
export function Avatar({
    name,
    email,
    className,
}: {
    name?: string;
    email: string | null;
    className?: string;
}) {
    return (
        <span
            aria-hidden="true"
            className={cx(
                'inline-flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold select-none',
                className ?? 'bg-tag-neutral text-charcoal',
            )}>
            {initialsOf(name, email)}
        </span>
    );
}
