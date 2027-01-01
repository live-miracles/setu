import type { ReactNode } from "react";
import {
  formatBitRate,
  formatUptime,
} from "../../../supabase/functions/_shared/cloud-format";
import { formatDateTime } from "../ui/format";
import { Card, Empty, Result, Tag, Typography } from "../ui/kit";
import { ListHeading } from "../ui/list-heading";
import { useApiQuery } from "../ui/resources";

const percent = (value: number | null) =>
  value === null ? "No data" : `${Math.round(value)}%`;

// Every Google Cloud instance, those that are on first. The route and the menu item
// are for administrators only (app.tsx, shell.tsx), and so is the API. The
// header's refresh button reads the numbers again.
export function CloudPage() {
  const { data, error, isLoading } = useApiQuery("getCloudInstances");
  return (
    <section className="app-page">
      <ListHeading title="Cloud" hint="Google Cloud instances, on and off." />
      {isLoading ? (
        <Card className="settings-form-card" loading />
      ) : error ? (
        <Result
          status="error"
          title="Could not read Google Cloud"
          subTitle={error.message}
        />
      ) : !data?.Configured ? (
        <Empty description="Google Cloud is not connected yet. The setup steps are in docs/deployment.md." />
      ) : !data.Instances.length ? (
        <Empty description="There are no instances." />
      ) : (
        <div className="grid gap-4">
          {data.Instances.map((instance) => (
            <InstanceCard key={instance.Id} instance={instance} />
          ))}
        </div>
      )}
    </section>
  );
}

// The rest (starting, stopping, repairing) pass within minutes.
const STATUS_LABELS: Record<string, string> = {
  TERMINATED: "Off",
  SUSPENDED: "Suspended",
};

export const isInstanceOn = (instance: CloudInstanceDTO) =>
  instance.Status === "RUNNING";

export function InstanceStatusTag({
  instance,
}: {
  instance: CloudInstanceDTO;
}) {
  const isOn = isInstanceOn(instance);
  return (
    <Tag color={!isOn ? "default" : instance.Idle ? "gold" : "green"} dot>
      {isOn
        ? instance.Idle
          ? "On · low traffic"
          : "On"
        : (STATUS_LABELS[instance.Status] ?? "Changing")}
    </Tag>
  );
}

function InstanceCard({ instance }: { instance: CloudInstanceDTO }) {
  const isOn = isInstanceOn(instance);
  const configuration = [
    instance.MachineType,
    instance.Cpus && `${instance.Cpus} vCPU`,
    instance.MemoryMb && `${+(instance.MemoryMb / 1024).toFixed(1)} GB RAM`,
    instance.Zone,
    instance.ExternalIp,
  ];
  return (
    <Card
      className="settings-form-card"
      title={instance.Name}
      extra={<InstanceStatusTag instance={instance} />}
    >
      <div className="grid gap-4">
        <div className="grid gap-0.5">
          <Typography.Text>
            {configuration.filter(Boolean).join(" · ")}
          </Typography.Text>
          <Typography.Text type="secondary" className="text-xs">
            {isOn ? (
              <>
                On for {formatUptime(instance.StartedAt) || "an unknown time"}
                {instance.StartedAt &&
                  ` · since ${formatDateTime(instance.StartedAt)}`}
                {instance.StartedBy && ` · started by ${instance.StartedBy}`}
              </>
            ) : instance.StoppedAt ? (
              `Last turned off ${formatDateTime(instance.StoppedAt)}`
            ) : (
              "Not running"
            )}
          </Typography.Text>
        </div>
        {isOn && (
          <dl className="m-0 grid grid-cols-2 gap-4 md:grid-cols-4">
            <Stat label="CPU" reading={instance.CpuPercent} format={percent} />
            <Stat
              label="RAM"
              reading={instance.MemoryPercent}
              format={percent}
              missing="Needs the Ops Agent"
            />
            <Stat
              label="Egress"
              reading={instance.EgressBps}
              format={formatBitRate}
            />
            <Stat
              label="Ingress"
              reading={instance.IngressBps}
              format={formatBitRate}
            />
          </dl>
        )}
      </div>
    </Card>
  );
}

function Stat({
  label,
  reading,
  format,
  missing = "Nothing in the last hour",
}: {
  label: string;
  reading: CloudReading;
  format: (value: number | null) => string;
  missing?: string;
}): ReactNode {
  return (
    <div className="grid content-start gap-0.5">
      <dt className="text-xs text-steel">{label}</dt>
      <dd className="m-0 text-lg font-semibold tabular-nums">
        {format(reading.latest)}
      </dd>
      <dd className="m-0 text-xs text-steel">
        {reading.average === null
          ? missing
          : `${format(reading.average)} last hour`}
      </dd>
    </div>
  );
}
