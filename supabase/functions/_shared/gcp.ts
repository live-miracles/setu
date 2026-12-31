// Reads the Compute Engine instances of one Google Cloud project, on or off, with
// their configuration and, for those that are on, their last hour of load. Read-only: the token asks for
// read scopes only. Used by the Cloud page (api) and the nightly idle check
// (email-dispatcher).

export type GcpConfig = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
};

// `latest` is the newest five minutes, `average` the last hour. Both are null
// when Google has no data for the instance.
export type Reading = { latest: number | null; average: number | null };

export type CloudInstance = {
  id: string;
  name: string;
  // Google's own word: RUNNING, TERMINATED (off), SUSPENDED, STOPPING...
  status: string;
  zone: string;
  machineType: string;
  cpus: number | null;
  memoryMb: number | null;
  externalIp: string;
  startedAt: string;
  // When it was last turned off; empty if it never was.
  stoppedAt: string;
  // Who started it, from the audit log; empty when it is off or unreadable.
  startedBy: string;
  cpuPercent: Reading;
  // Compute Engine cannot see inside the machine: needs the Ops Agent on it.
  memoryPercent: Reading;
  egressBps: Reading;
  ingressBps: Reading;
};

// An instance sending less than this on average over the last hour is idle.
export const IDLE_EGRESS_BPS = 1_000_000;
const WINDOW_MS = 60 * 60 * 1000;
// Google shows a sample up to four minutes after it was taken.
const METRIC_DELAY_MS = 4 * 60 * 1000;
const NO_READING: Reading = { latest: null, average: null };

const SCOPES = ["compute.readonly", "monitoring.read", "logging.read"]
  .map((scope) => `https://www.googleapis.com/auth/${scope}`)
  .join(" ");

/** Null when the secret is not set, so a deployment without it still works. */
export function readGcpConfig(
  serviceAccountKey: string | undefined,
  projectId: string | undefined,
): GcpConfig | null {
  if (!serviceAccountKey?.trim()) return null;
  let key: Record<string, unknown>;
  try {
    key = JSON.parse(serviceAccountKey);
  } catch {
    // The parser's own message can quote part of the key.
    throw new Error("GCP_SERVICE_ACCOUNT_KEY is not valid JSON.");
  }
  const config = {
    projectId: projectId?.trim() || String(key.project_id || ""),
    clientEmail: String(key.client_email || ""),
    privateKey: String(key.private_key || ""),
  };
  if (!config.projectId || !config.clientEmail || !config.privateKey)
    throw new Error(
      "GCP_SERVICE_ACCOUNT_KEY is missing project_id, client_email or private_key.",
    );
  return config;
}

/**
 * On for at least an hour and sending almost nothing. No egress data counts as
 * idle: a reminder too many beats an instance left on unnoticed.
 */
export function isIdle(instance: CloudInstance, now = Date.now()): boolean {
  if (instance.status !== "RUNNING") return false;
  if (now - Date.parse(instance.startedAt) < WINDOW_MS + METRIC_DELAY_MS)
    return false;
  const { average } = instance.egressBps;
  return average === null || average < IDLE_EGRESS_BPS;
}

export async function listInstances(
  config: GcpConfig,
): Promise<CloudInstance[]> {
  const get = await authorizedClient(config);
  const compute = `https://compute.googleapis.com/compute/v1/projects/${config.projectId}`;

  const found: Json[] = [];
  let pageToken = "";
  do {
    const page = await get(
      `${compute}/aggregated/instances?${new URLSearchParams(pageToken ? { pageToken } : {})}`,
    );
    for (const zone of Object.values<Json>(page.items || {}))
      found.push(...(zone.instances || []));
    pageToken = page.nextPageToken || "";
  } while (pageToken);
  if (!found.length) return [];
  const isOn = (instance: Json) => instance.status === "RUNNING";

  const machineTypes = new Map<string, Promise<Json>>();
  for (const { machineType } of found) {
    if (!machineTypes.has(machineType)) {
      const path = String(machineType).split("/zones/")[1];
      machineTypes.set(
        machineType,
        // Without it the page only lacks the CPU count and memory size.
        get(`${compute}/zones/${path}`).catch(logged("machine type")),
      );
    }
  }

  const [cpu, memory, egress, ingress] = !found.some(isOn)
    ? Array.from({ length: 4 }, () => new Map<string, Reading>())
    : await Promise.all([
        readMetric(
          get,
          config,
          "compute.googleapis.com/instance/cpu/utilization",
        ),
        readMetric(
          get,
          config,
          "agent.googleapis.com/memory/percent_used",
          'metric.labels.state = "used"',
        ),
        readMetric(
          get,
          config,
          "compute.googleapis.com/instance/network/sent_bytes_count",
        ),
        readMetric(
          get,
          config,
          "compute.googleapis.com/instance/network/received_bytes_count",
        ),
      ]);

  return Promise.all(
    found.map(async (instance): Promise<CloudInstance> => {
      const id = String(instance.id);
      const startedAt = String(
        instance.lastStartTimestamp || instance.creationTimestamp || "",
      );
      const type = await machineTypes.get(instance.machineType);
      return {
        id,
        name: String(instance.name),
        status: String(instance.status),
        zone: lastSegment(instance.zone),
        machineType: lastSegment(instance.machineType),
        cpus: type?.guestCpus ?? null,
        memoryMb: type?.memoryMb ?? null,
        externalIp:
          instance.networkInterfaces?.[0]?.accessConfigs?.[0]?.natIP || "",
        startedAt,
        stoppedAt: String(
          (instance.status === "SUSPENDED" &&
            instance.lastSuspendedTimestamp) ||
            instance.lastStopTimestamp ||
            "",
        ),
        startedBy: isOn(instance)
          ? await findStarter(get, config, id, startedAt)
          : "",
        cpuPercent: scaled(cpu.get(id), 100),
        memoryPercent: scaled(memory.get(id), 1),
        egressBps: scaled(egress.get(id), 8),
        ingressBps: scaled(ingress.get(id), 8),
      };
    }),
  ).then((rows) =>
    // Those that are on first.
    rows.sort(
      (a, b) =>
        Number(isOn(b)) - Number(isOn(a)) || a.name.localeCompare(b.name),
    ),
  );
}

type Json = Record<string, any>;
type Get = (url: string, body?: Json) => Promise<Json>;

class GcpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** One value every five minutes per instance, for the last hour. */
async function readMetric(
  get: Get,
  config: GcpConfig,
  type: string,
  extraFilter = "",
): Promise<Map<string, Reading>> {
  const end = Date.now() - METRIC_DELAY_MS;
  const isCounter = type.endsWith("_bytes_count");
  const params = new URLSearchParams({
    filter: [
      `metric.type = "${type}"`,
      'resource.type = "gce_instance"',
      extraFilter,
    ]
      .filter(Boolean)
      .join(" AND "),
    "interval.startTime": new Date(end - WINDOW_MS).toISOString(),
    "interval.endTime": new Date(end).toISOString(),
    "aggregation.alignmentPeriod": "300s",
    // Counters become bytes per second; an instance can have several series.
    "aggregation.perSeriesAligner": isCounter ? "ALIGN_RATE" : "ALIGN_MEAN",
    "aggregation.crossSeriesReducer": isCounter ? "REDUCE_SUM" : "REDUCE_MEAN",
    "aggregation.groupByFields": "resource.labels.instance_id",
  });
  const readings = new Map<string, Reading>();
  let pageToken = "";
  do {
    if (pageToken) params.set("pageToken", pageToken);
    let page: Json;
    try {
      page = await get(
        `https://monitoring.googleapis.com/v3/projects/${config.projectId}/timeSeries?${params}`,
      );
    } catch (error) {
      // The project has never received this metric (no Ops Agent anywhere).
      if (error instanceof GcpError && error.status === 404) return readings;
      throw error;
    }
    for (const series of page.timeSeries || []) {
      // Newest first.
      const values = (series.points || []).map((point: Json) =>
        Number(point.value.doubleValue ?? point.value.int64Value),
      ) as number[];
      if (values.length)
        readings.set(String(series.resource?.labels?.instance_id), {
          latest: values[0],
          average:
            values.reduce((sum, value) => sum + value, 0) / values.length,
        });
    }
    pageToken = page.nextPageToken || "";
  } while (pageToken);
  return readings;
}

/** A missing name must not hide the instance, so a failure is only logged. */
async function findStarter(
  get: Get,
  config: GcpConfig,
  id: string,
  startedAt: string,
): Promise<string> {
  const since = Date.parse(startedAt) - 10 * 60 * 1000;
  if (!Number.isFinite(since)) return "";
  const found = await get("https://logging.googleapis.com/v2/entries:list", {
    resourceNames: [`projects/${config.projectId}`],
    filter: [
      `logName = "projects/${config.projectId}/logs/cloudaudit.googleapis.com%2Factivity"`,
      'resource.type = "gce_instance"',
      `resource.labels.instance_id = "${id}"`,
      String.raw`protoPayload.methodName =~ "compute\.instances\.(start|insert|resume)$"`,
      `timestamp >= "${new Date(since).toISOString()}"`,
    ].join(" AND "),
    orderBy: "timestamp desc",
    pageSize: 1,
  }).catch(logged("audit log"));
  return String(
    found.entries?.[0]?.protoPayload?.authenticationInfo?.principalEmail || "",
  );
}

function logged(what: string) {
  return (error: unknown): Json => {
    console.error(`Could not read the ${what}: ${String(error)}`);
    return {};
  };
}

function lastSegment(url: unknown): string {
  return String(url || "")
    .split("/")
    .pop()!;
}

function scaled(reading: Reading | undefined, factor: number): Reading {
  const { latest, average } = reading ?? NO_READING;
  return {
    latest: latest === null ? null : latest * factor,
    average: average === null ? null : average * factor,
  };
}

async function authorizedClient(config: GcpConfig): Promise<Get> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: await signedJwt(config),
    }),
  });
  const token = await response.json().catch(() => ({}));
  if (!response.ok || !token.access_token)
    throw new Error(
      `Google Cloud sign-in failed with HTTP ${response.status}: ${token.error || "no access token"}`,
    );

  return async (url, body) => {
    const reply = await fetch(url, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await reply.json().catch(() => ({}));
    if (!reply.ok)
      throw new GcpError(
        reply.status,
        `${new URL(url).hostname} answered HTTP ${reply.status}: ${data.error?.message || "no details"}`,
      );
    return data;
  };
}

/** A service account signs its own short-lived request for an access token. */
async function signedJwt(config: GcpConfig): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) =>
    base64Url(new TextEncoder().encode(JSON.stringify(value)));
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: config.clientEmail,
    scope: SCOPES,
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const der = atob(
    config.privateKey.replace(/-----[^-]+-----/g, "").replace(/\s/g, ""),
  );
  const key = await crypto.subtle.importKey(
    "pkcs8",
    Uint8Array.from(der, (char) => char.charCodeAt(0)),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned),
  );
  return `${unsigned}.${base64Url(new Uint8Array(signature))}`;
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
