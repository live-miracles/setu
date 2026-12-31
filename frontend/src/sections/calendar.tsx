import { useApiQuery } from '../ui/resources';
import { useBlocks, usePlaces, useProgramTypes } from '../ui/reference';
import { Button, Empty, Space, Typography } from '../ui/kit';
import { Icon } from '../ui/icons';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { programRequestPath } from '../paths';
import { formatLocalDateOnly } from '../ui/date';
import { buildCalendarTableModel } from '../ui/calendar-table';
import { toneProps } from '../ui/tone';
import { Page } from './page';

function blockCoversDate(block: Block, isoDate: string): boolean {
    const startDate = block.StartDateTime.slice(0, 10);
    const endDate = block.EndDateTime.slice(0, 10);
    return startDate <= isoDate && endDate >= isoDate;
}

export function Calendar() {
    const places = usePlaces();
    const programTypes = useProgramTypes();
    const blocks = useBlocks();
    const [month, setMonth] = useState(() => {
        const today = new Date();
        return new Date(today.getFullYear(), today.getMonth(), 1);
    });
    const year = month.getFullYear();
    const monthNumber = month.getMonth() + 1;
    const todayIso = formatLocalDateOnly(new Date());
    const monthStartIso = formatLocalDateOnly(month);
    const monthEndIso = formatLocalDateOnly(new Date(year, monthNumber, 0));
    // The query is keyed by (operation, args), so each month gets its own
    // cache entry automatically — paging back to a month already visited this
    // session renders instantly, with no hand-rolled cache/version bookkeeping.
    const query = useApiQuery('getCalendarMonth', year, monthNumber);
    const monthData = query.isSuccess ? query.data : null;
    const loading = query.isLoading;
    const calendarPrograms = monthData?.programs || [];
    const calendarPlaces = monthData?.places || places;
    const calendar = buildCalendarTableModel(
        calendarPrograms,
        calendarPlaces,
        programTypes,
        todayIso,
        monthStartIso,
        monthEndIso,
        blocks,
    );
    return (
        <Page
            title="Calendar"
            titleInNav
            className="calendar-page"
            headingContent={
                <Space>
                    <Button
                        type="text"
                        icon={<Icon name="chevronLeft" />}
                        onClick={() => setMonth(new Date(year, month.getMonth() - 1, 1))}
                        aria-label="Previous month"
                        title="Previous month"
                    />
                    <Typography.Text strong>
                        {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                    </Typography.Text>
                    <Button
                        type="text"
                        icon={<Icon name="chevronRight" />}
                        onClick={() => setMonth(new Date(year, month.getMonth() + 1, 1))}
                        aria-label="Next month"
                        title="Next month"
                    />
                </Space>
            }>
            {/* A refresh keeps the grid up: only a month we have nothing for yet
                is worth replacing with a loading line. */}
            {loading && !monthData ? (
                <Typography.Text type="secondary">Loading calendar…</Typography.Text>
            ) : calendar.rows.length ? (
                <div className="calendar-table-scroll">
                    <table className="calendar-table">
                        <colgroup>
                            <col className="calendar-date-column" />
                            {calendar.places.map((place) => (
                                <col key={place.Id} className="calendar-place-column" />
                            ))}
                            <col className="calendar-spacer-column" />
                        </colgroup>
                        <thead>
                            <tr>
                                <th scope="col" className="calendar-date-header">
                                    Date
                                </th>
                                {calendar.places.map((place) => (
                                    <th
                                        key={place.Id}
                                        scope="col"
                                        className="calendar-place-header">
                                        {place.Name}
                                    </th>
                                ))}
                                <th
                                    scope="col"
                                    className="calendar-spacer-header"
                                    aria-hidden="true"
                                />
                            </tr>
                        </thead>
                        <tbody>
                            {calendar.rows.map((row) =>
                                (() => {
                                    const globalBlock = blocks.some(
                                        (block) =>
                                            !block.Place && blockCoversDate(block, row.isoDate),
                                    );
                                    return (
                                        <tr
                                            key={row.isoDate}
                                            className={[
                                                row.isoDate === todayIso
                                                    ? 'calendar-today-row'
                                                    : '',
                                                globalBlock ? 'calendar-blocked-row' : '',
                                            ]
                                                .filter(Boolean)
                                                .join(' ')}>
                                            <th scope="row" className="calendar-date-cell">
                                                {row.label}
                                            </th>
                                            {row.places.map((place) => {
                                                const placeBlocked =
                                                    !globalBlock &&
                                                    blocks.some(
                                                        (block) =>
                                                            block.Place === place.placeId &&
                                                            blockCoversDate(block, row.isoDate),
                                                    );
                                                return (
                                                    <td
                                                        key={`${row.isoDate}-${place.placeId}`}
                                                        className={`calendar-place-cell${
                                                            placeBlocked
                                                                ? ' calendar-blocked-place-cell'
                                                                : ''
                                                        }`}>
                                                        {place.blocks.map((block) => {
                                                            const tone = toneProps(
                                                                block.color,
                                                                'calendar-program-block',
                                                                ['accent'],
                                                            );
                                                            return (
                                                                <Link
                                                                    key={block.programId}
                                                                    className={tone.className}
                                                                    to={programRequestPath(
                                                                        block.programId,
                                                                    )}
                                                                    style={tone.style}
                                                                    aria-label={`Open ${block.title}`}>
                                                                    <span className="calendar-program-title">
                                                                        {block.title}
                                                                    </span>
                                                                    {block.sessions.map(
                                                                        (session) => (
                                                                            <span
                                                                                key={`${session.startDateTime}-${session.label}`}
                                                                                className="calendar-session-line">
                                                                                {session.label}
                                                                            </span>
                                                                        ),
                                                                    )}
                                                                </Link>
                                                            );
                                                        })}
                                                    </td>
                                                );
                                            })}
                                            <td
                                                className="calendar-spacer-cell"
                                                aria-hidden="true"
                                            />
                                        </tr>
                                    );
                                })(),
                            )}
                        </tbody>
                    </table>
                </div>
            ) : (
                <Empty>No approved programs scheduled.</Empty>
            )}
        </Page>
    );
}
