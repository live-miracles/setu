import { Button, Card, Empty, Space, Tag, Typography } from "../ui/kit";
import { Icon } from "../ui/icons";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useNavigate } from "react-router-dom";
import {
  cloudPath,
  inventoryPath,
  inventoryRequestPath,
  programRequestPath,
  rosterPath,
} from "../paths";
import { isPlainLeftClick } from "../ui/link-click";
import {
  formatDateTime,
  formatProgramDateRangeFromBounds,
  formatTimeOfDay,
} from "../ui/format";
import { formatLocalDateOnly } from "../ui/date";
import { toneProps } from "../ui/tone";
import { statusLabel } from "../ui/request-block";
import { requestStatusTagColor } from "../ui/request-status";
import { canManageConfig, canSeeRoster } from "../workflows";
import { WORKBENCH_STATUS_QUERY_PARAM } from "../config";
import { groupHomeRequests, type HomeRequest } from "../ui/home-requests";
import { useIsWideViewport } from "../ui/viewport";
import { isViewVisible } from "../ui/views";
import { DashboardGate } from "../ui/dashboard";
import { useHomeContent, useMeQuery, useShiftTypes } from "../ui/reference";
import { useApiQuery } from "../ui/resources";
import {
  formatBitRate,
  formatUptime,
} from "../../../supabase/functions/_shared/cloud-format";
import { InstanceStatusTag, isInstanceOn } from "./cloud";

function Page({ children }: { children: React.ReactNode }) {
  return <section className="app-page">{children}</section>;
}

function EmptyState({
  children = "Nothing here yet.",
}: {
  children?: React.ReactNode;
}) {
  return <Empty description={children} />;
}

function sectionTitle(title: string, count: number | string) {
  return (
    <Space size="small">
      <span>{title}</span>
      <Tag>{count}</Tag>
    </Space>
  );
}

function sectionAction(title: string, onClick: () => void) {
  return (
    <Button
      type="text"
      size="small"
      icon={<Icon name="chevronRight" />}
      onClick={onClick}
      aria-label={`Open ${title}`}
      title={`Open ${title}`}
    />
  );
}

type RequestKind = HomeRequest["kind"];

const requestPath = (kind: RequestKind, id: string) =>
  kind === "programs" ? programRequestPath(id) : inventoryRequestPath(id);

// Program requests are PRG-n everywhere else (detail page, request blocks).
const requestSerial = (kind: RequestKind, displayId: number) =>
  `${kind === "programs" ? "PRG" : "REQ"}-${displayId}`;

// Home rows share one hierarchy so neighbouring text doesn't blur together: the
// request's name is the one emphasised piece, its serial and details are gray.
// (Buttons are medium weight, hence the explicit font-normal on the quiet parts.)
function RequestTitle({
  kind,
  request,
}: {
  kind: RequestKind;
  request: DashboardComment["request"];
}) {
  return (
    <span className="home-list-title">
      <span className="mr-1.5 font-normal text-steel">
        {requestSerial(kind, request.DisplayId)}
      </span>
      <span className="font-semibold">{request.Name}</span>
    </span>
  );
}

const requestDates = (entry: HomeRequest): string =>
  entry.kind === "programs"
    ? formatProgramDateRangeFromBounds(
        entry.request.sessionStart,
        entry.request.sessionEnd,
      )
    : formatProgramDateRangeFromBounds(
        entry.request.StartDate,
        entry.request.EndDate,
      );

function HomeLinkList<T>({
  items,
  getKey,
  getHref,
  onOpen,
  render,
}: {
  items: T[];
  getKey: (item: T) => string;
  getHref: (item: T) => string;
  onOpen: (item: T) => void;
  render: (item: T) => React.ReactNode;
}) {
  if (!items.length) return <EmptyState />;
  return items.map((item) => (
    <div key={getKey(item)} className="home-row -mx-5 max-md:-mx-4">
      <Button
        type="text"
        block
        className="home-list-button h-auto! rounded-none! px-5! py-2.5! text-left max-md:px-4!"
        href={getHref(item)}
        onClick={(event) => {
          if (!isPlainLeftClick(event)) return;
          event.preventDefault();
          onOpen(item);
        }}
      >
        {render(item)}
      </Button>
    </div>
  ));
}

type Shift = DashboardPayload["upcomingRosters"][number];

// Heading for a day's shifts: the day stays strong, the date recedes.
function ShiftsHeading({ day, date }: { day: string; date: string }) {
  return (
    <div className="flex items-baseline gap-2 pt-3 pb-1 text-[13px]">
      <Typography.Title level={5}>{day}</Typography.Title>
      <span className="text-steel">{date}</span>
    </div>
  );
}

// One line per shift: the volunteer, a badge in the shift type's own colour (as on
// the roster), and the hours in gray.
function ShiftList({
  shifts,
  shiftColors,
  onOpen,
}: {
  shifts: Shift[];
  shiftColors: Map<string, string>;
  onOpen: () => void;
}) {
  if (!shifts.length)
    return <p className="m-0 pb-3 text-[13px] text-steel">No shifts.</p>;
  return (
    <div>
      {shifts.map((shift) => {
        const tone = toneProps(shiftColors.get(shift.ShiftTypeId));
        const hours = [
          formatTimeOfDay(shift.StartTime),
          formatTimeOfDay(shift.EndTime),
        ]
          .filter(Boolean)
          .join(" – ");
        return (
          <div key={shift.Id} className="-mx-5 max-md:-mx-4">
            <Button
              type="text"
              block
              className="home-list-button h-auto! rounded-none! px-5! py-2.5! text-left max-md:px-4!"
              onClick={onOpen}
            >
              <div className="home-list-row">
                <span className="home-list-title text-left font-medium">
                  {shift.userName || (
                    <span className="font-normal text-steel italic">
                      Unassigned
                    </span>
                  )}
                </span>
                <Tag className={tone.className} style={tone.style}>
                  {shift.Name || shift.ShiftName}
                </Tag>
                {hours && (
                  <span className="min-w-24 shrink-0 text-right text-[13px] font-normal text-steel tabular-nums">
                    {hours}
                  </span>
                )}
              </div>
            </Button>
          </div>
        );
      })}
    </div>
  );
}

function HomeRequestList({ entries }: { entries: HomeRequest[] }) {
  const navigate = useNavigate();
  return (
    <HomeLinkList
      items={entries}
      getKey={({ kind, request }) => `${kind}-${request.Id}`}
      getHref={({ kind, request }) => requestPath(kind, request.Id)}
      onOpen={({ kind, request }) =>
        void navigate(requestPath(kind, request.Id))
      }
      render={(entry) => {
        const overdue = entry.kind === "inventory" && entry.overdue;
        return (
          <div className="flex w-full min-w-0 flex-col gap-0.5 text-left">
            <div className="home-list-row">
              <RequestTitle kind={entry.kind} request={entry.request} />
              <Tag
                dot
                color={requestStatusTagColor(entry.request.Status, overdue)}
              >
                {overdue ? "Overdue" : statusLabel(entry.request.Status)}
              </Tag>
            </div>
            <span className="truncate text-[13px] font-normal text-steel">
              {[
                entry.request.userName || "Unknown requester",
                requestDates(entry),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        );
      }}
    />
  );
}

// The Google Cloud instances that are on, for administrators. It asks Google, so
// it loads apart from the dashboard and stays away while loading, when nothing is
// on, and on an error (which the Cloud page explains).
function CloudCard() {
  const navigate = useNavigate();
  const { data } = useApiQuery("getCloudInstances");
  const instances = (data?.Instances ?? []).filter(isInstanceOn);
  if (!instances.length) return null;
  const open = () => void navigate(cloudPath);
  return (
    <Card
      title={sectionTitle("Cloud instances on", instances.length)}
      className="home-list-card"
      extra={sectionAction("Cloud", open)}
    >
      <HomeLinkList
        items={instances}
        getKey={(instance) => instance.Id}
        getHref={() => cloudPath}
        onOpen={open}
        render={(instance) => (
          <div className="flex w-full min-w-0 flex-col gap-0.5 text-left">
            <div className="home-list-row">
              <span className="home-list-title font-semibold">
                {instance.Name}
              </span>
              <InstanceStatusTag instance={instance} />
            </div>
            <span className="truncate text-[13px] font-normal text-steel">
              {[
                `On for ${formatUptime(instance.StartedAt) || "an unknown time"}`,
                `Egress ${formatBitRate(instance.EgressBps.latest)}`,
                instance.MachineType,
              ].join(" · ")}
            </span>
          </div>
        )}
      />
    </Card>
  );
}

export function Home() {
  return (
    <DashboardGate>
      {(dashboard) => <HomeCards dashboard={dashboard} />}
    </DashboardGate>
  );
}

function HomeCards({ dashboard }: { dashboard: DashboardPayload }) {
  const navigate = useNavigate();
  const homeContent = useHomeContent();
  const me = useMeQuery().data;
  const shiftTypes = useShiftTypes();
  const wide = useIsWideViewport();
  const todayIso = formatLocalDateOnly(new Date());
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrowIso = formatLocalDateOnly(tomorrowDate);
  const shortDate = (dateIso: string) =>
    new Date(`${dateIso}T00:00:00`).toLocaleDateString(undefined, {
      day: "numeric",
      month: "short",
    });
  const shiftsForDate = (dateIso: string) =>
    dashboard.upcomingRosters
      .filter(
        (roster) => roster.StartDate <= dateIso && roster.EndDate >= dateIso,
      )
      .sort((a, b) =>
        `${a.StartTime}|${a.Name}|${a.userName}`.localeCompare(
          `${b.StartTime}|${b.Name}|${b.userName}`,
        ),
      );
  const shiftColors = new Map(shiftTypes.map((type) => [type.Id, type.Color]));
  // Views an admin hid (Other settings) leave their cards off the home screen.
  const showPrograms = isViewVisible(homeContent, "programs");
  const showInventory = isViewVisible(homeContent, "inventory");
  const showRoster =
    isViewVisible(homeContent, "roster") && Boolean(me && canSeeRoster(me));
  const recentComments = dashboard.recentComments
    .filter(({ kind }) => (kind === "programs" ? showPrograms : showInventory))
    .sort(
      (a, b) =>
        new Date(b.comment.Timestamp).getTime() -
        new Date(a.comment.Timestamp).getTime(),
    );

  const { attention, out, drafts } = groupHomeRequests(
    showPrograms ? dashboard.pendingProgramRequests : [],
    showInventory ? dashboard.ongoingInventoryRequests : [],
  );
  // The server lists a bounded sample, so past it a count is a minimum.
  const sampled =
    (showPrograms &&
      dashboard.pendingProgramCount >
        dashboard.pendingProgramRequests.length) ||
    (showInventory &&
      dashboard.ongoingInventoryCount >
        dashboard.ongoingInventoryRequests.length);
  const countOf = (entries: HomeRequest[]) =>
    sampled ? `${entries.length}+` : entries.length;

  const attentionCard = (showPrograms || showInventory) && (
    <Card
      key="attention"
      title={sectionTitle("Needs attention", countOf(attention))}
      className="home-list-card"
    >
      {attention.length ? (
        <HomeRequestList entries={attention} />
      ) : (
        <EmptyState>Nothing is waiting for approval or overdue.</EmptyState>
      )}
    </Card>
  );
  const outCard = out.length > 0 && (
    <Card
      key="out"
      title={sectionTitle("Equipment out", countOf(out))}
      className="home-list-card"
      extra={sectionAction(
        "Equipment out",
        () =>
          void navigate(
            `${inventoryPath}?${WORKBENCH_STATUS_QUERY_PARAM}=issued`,
          ),
      )}
    >
      <HomeRequestList entries={out} />
    </Card>
  );
  const draftsCard = drafts.length > 0 && (
    <Card
      key="drafts"
      title={sectionTitle("Drafts", countOf(drafts))}
      className="home-list-card"
    >
      <HomeRequestList entries={drafts} />
    </Card>
  );
  const shiftsCard = showRoster && (
    <Card
      key="shifts"
      title="Shifts"
      className="home-list-card"
      extra={sectionAction("Roster", () => void navigate(rosterPath))}
    >
      <ShiftsHeading day="Today" date={shortDate(todayIso)} />
      <ShiftList
        shifts={shiftsForDate(todayIso)}
        shiftColors={shiftColors}
        onOpen={() => void navigate(rosterPath)}
      />
      <div className="-mx-5 mt-1 border-t border-line max-md:-mx-4" />
      <ShiftsHeading day="Tomorrow" date={shortDate(tomorrowIso)} />
      <ShiftList
        shifts={shiftsForDate(tomorrowIso)}
        shiftColors={shiftColors}
        onOpen={() => void navigate(rosterPath)}
      />
    </Card>
  );
  const cloudCard = me && canManageConfig(me) && <CloudCard key="cloud" />;
  const commentsCard = (showPrograms || showInventory) && (
    <Card
      key="comments"
      title="Recent comments"
      className="home-list-card home-recent-comments"
    >
      <HomeLinkList
        items={recentComments}
        getKey={({ comment }) => comment.Id}
        getHref={({ request, kind }) => requestPath(kind, request.Id)}
        onOpen={({ request, kind }) =>
          void navigate(requestPath(kind, request.Id))
        }
        render={({ comment, request, kind }) => (
          <div className="home-comment-row">
            <RequestTitle kind={kind} request={request} />
            <span className="truncate text-xs font-normal text-steel">
              <span className="font-medium text-charcoal">
                {comment.userName || comment.UserId}
              </span>{" "}
              · {formatDateTime(comment.Timestamp)}
            </span>
            <div className="home-comment-message text-[13px] font-normal text-charcoal">
              {comment.Message}
            </div>
          </div>
        )}
      />
    </Card>
  );
  const guidelinesCard = homeContent.Guidelines && (
    <Card key="guidelines">
      <div className="guidelines-markdown text-sm text-ink/75">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>
          {homeContent.Guidelines}
        </ReactMarkdown>
      </div>
    </Card>
  );

  // Work comes first and the guidelines, read once, last. On a wide screen the
  // requests take the main column and each column ends where its own cards do.
  const main = [attentionCard, outCard, draftsCard].filter(Boolean);
  const side = [shiftsCard, cloudCard, commentsCard, guidelinesCard].filter(
    Boolean,
  );
  const columns =
    wide && main.length && side.length
      ? [main, side]
      : [
          [
            attentionCard,
            shiftsCard,
            cloudCard,
            outCard,
            draftsCard,
            commentsCard,
            guidelinesCard,
          ].filter(Boolean),
        ];

  return (
    <Page>
      <Typography.Title
        level={2}
        className="home-section max-md:sr-only max-md:w-px!"
      >
        Home
      </Typography.Title>
      <div
        className={`home-section grid items-start gap-4${
          columns.length > 1 ? " grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : ""
        }`}
      >
        {columns.map((cards, index) => (
          <div key={index} className="grid min-w-0 gap-4">
            {cards}
          </div>
        ))}
      </div>
    </Page>
  );
}
