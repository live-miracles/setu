import assert from "node:assert/strict";
import { createVerify, generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { loadBundle } from "./test-support.mjs";

const { gcp, email, format, cloud } = await loadBundle(
  `export * as gcp from './supabase/functions/_shared/gcp.ts';
   export * as email from './supabase/functions/email-dispatcher/idle-instances.ts';
   export * as format from './supabase/functions/_shared/cloud-format.ts';
   export * as cloud from './supabase/functions/api/cloud.ts';`,
  { banner: "globalThis.Deno ??= { env: { get: () => undefined } };" },
);

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const key = JSON.stringify({
  project_id: "example-project",
  client_email: "monitor@example-project.iam.gserviceaccount.com",
  private_key: privateKey,
});
const HOUR = 3_600_000;
const hoursAgo = (hours) => new Date(Date.now() - hours * HOUR).toISOString();

// Answers like Google would; `overrides` replaces the answer for a URL part.
function fakeGoogle(t, overrides = {}) {
  const calls = [];
  const zone = "https://www.googleapis.com/compute/v1/projects/p/zones/zone-a";
  const series = (id, ...values) => ({
    resource: { labels: { instance_id: id } },
    points: values.map((doubleValue) => ({ value: { doubleValue } })),
  });
  const answers = {
    "oauth2.googleapis.com/token": () => ({ access_token: "token" }),
    "aggregated/instances": (url) =>
      url.searchParams.has("pageToken")
        ? {
            items: {
              "zones/zone-a": {
                instances: [
                  {
                    id: "1",
                    name: "alpha",
                    status: "RUNNING",
                    zone,
                    machineType: `${zone}/machineTypes/n2d-highcpu-4`,
                    lastStartTimestamp: hoursAgo(5),
                    // No external address: the old script crashed on this.
                    networkInterfaces: [{}],
                  },
                ],
              },
            },
          }
        : {
            nextPageToken: "next",
            items: {
              "zones/empty": { warning: {} },
              "zones/zone-a": {
                instances: [
                  {
                    id: "2",
                    name: "beta",
                    status: "RUNNING",
                    zone,
                    machineType: `${zone}/machineTypes/n2d-highcpu-4`,
                    lastStartTimestamp: hoursAgo(5),
                    networkInterfaces: [
                      { accessConfigs: [{ natIP: "203.0.113.2" }] },
                    ],
                  },
                ],
              },
            },
          },
    "machineTypes/": () => ({ guestCpus: 4, memoryMb: 4096 }),
    cpu: () => ({ timeSeries: [series("1", 0.5, 0.25)] }),
    percent_used: () => [404, { error: { message: "Cannot find metric" } }],
    // Bytes a second: 1 sends 8 kbps, 2 sends 16 Mbps now and 12 on average.
    sent_bytes: () => ({
      timeSeries: [series("1", 1000, 1000), series("2", 2e6, 1e6)],
    }),
    received_bytes: () => ({}),
    "entries:list": () => ({
      entries: [
        {
          protoPayload: {
            authenticationInfo: { principalEmail: "starter@example.org" },
          },
        },
      ],
    }),
    ...overrides,
  };
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(input);
    calls.push({ url, init });
    const match = Object.keys(answers).find((part) =>
      decodeURIComponent(url.href).includes(part),
    );
    assert.ok(match, `unexpected request: ${url}`);
    const answer = answers[match](url);
    const [status, body] = Array.isArray(answer) ? answer : [200, answer];
    return Response.json(body, { status });
  });
  return calls;
}

test("running instances are read with their configuration and load", async (t) => {
  const calls = fakeGoogle(t);
  const [alpha, beta, ...rest] = await gcp.listInstances(
    gcp.readGcpConfig(key),
  );
  assert.equal(rest.length, 0);
  assert.equal(alpha.name, "alpha");
  assert.equal(alpha.machineType, "n2d-highcpu-4");
  assert.equal(alpha.zone, "zone-a");
  assert.equal(alpha.cpus, 4);
  assert.equal(alpha.memoryMb, 4096);
  assert.equal(alpha.externalIp, "");
  assert.equal(alpha.startedBy, "starter@example.org");
  assert.deepEqual(alpha.cpuPercent, { latest: 50, average: 37.5 });
  assert.deepEqual(alpha.egressBps, { latest: 8000, average: 8000 });
  // No Ops Agent in the project, and no ingress series.
  assert.deepEqual(alpha.memoryPercent, { latest: null, average: null });
  assert.deepEqual(alpha.ingressBps, { latest: null, average: null });
  assert.equal(beta.externalIp, "203.0.113.2");
  assert.deepEqual(beta.egressBps, { latest: 16e6, average: 12e6 });
  // One lookup per distinct machine type.
  const typeCalls = calls.filter(({ url }) =>
    url.pathname.includes("machineTypes"),
  );
  assert.equal(typeCalls.length, 1);
  assert.equal(
    typeCalls[0].url.pathname,
    "/compute/v1/projects/example-project/zones/zone-a/machineTypes/n2d-highcpu-4",
  );
});

test("instances that are off are listed after those on, without load lookups", async (t) => {
  const zone = "https://www.googleapis.com/compute/v1/projects/p/zones/zone-a";
  const make = (id, name, status) => ({
    id,
    name,
    status,
    zone,
    machineType: `${zone}/machineTypes/n2d-highcpu-4`,
    lastStartTimestamp: hoursAgo(9),
    lastStopTimestamp: hoursAgo(7),
  });
  const list = (...instances) => ({
    "aggregated/instances": () => ({ items: { z: { instances } } }),
  });
  let calls = fakeGoogle(
    t,
    list(make("3", "aaa", "TERMINATED"), make("1", "zzz", "RUNNING")),
  );
  const [on, off] = await gcp.listInstances(gcp.readGcpConfig(key));
  assert.equal(on.name, "zzz");
  assert.equal(off.status, "TERMINATED");
  assert.equal(off.cpus, 4);
  assert.ok(Date.parse(off.stoppedAt));
  assert.equal(off.startedBy, "");
  const logReads = () =>
    calls.filter(({ url }) => url.href.includes("entries:list")).length;
  assert.equal(logReads(), 1);

  t.mock.reset();
  calls = fakeGoogle(t, list(make("3", "aaa", "TERMINATED")));
  await gcp.listInstances(gcp.readGcpConfig(key));
  assert.equal(logReads(), 0);
  assert.ok(!calls.some(({ url }) => url.hostname.startsWith("monitoring")));
});

test("sign-in uses a correctly signed token request with read-only scopes", async (t) => {
  const calls = fakeGoogle(t);
  await gcp.listInstances(gcp.readGcpConfig(key));
  const [header, claims, signature] = calls[0].init.body
    .get("assertion")
    .split(".");
  assert.ok(
    createVerify("RSA-SHA256")
      .update(`${header}.${claims}`)
      .verify(publicKey, signature, "base64url"),
  );
  const { scope } = JSON.parse(Buffer.from(claims, "base64url"));
  for (const part of scope.split(" ")) assert.match(part, /\.(readonly|read)$/);
});

test("a missing starter keeps the instance; a failed egress read is an error", async (t) => {
  t.mock.method(console, "error", () => {});
  fakeGoogle(t, { "entries:list": () => [403, {}] });
  const [alpha] = await gcp.listInstances(gcp.readGcpConfig(key));
  assert.equal(alpha.startedBy, "");

  t.mock.reset();
  fakeGoogle(t, {
    sent_bytes: () => [403, { error: { message: "Permission denied" } }],
  });
  await assert.rejects(
    gcp.listInstances(gcp.readGcpConfig(key)),
    /HTTP 403: Permission denied/,
  );
});

test("configuration is optional, and a bad key is refused without quoting it", () => {
  assert.equal(gcp.readGcpConfig(undefined), null);
  assert.equal(gcp.readGcpConfig(key, " other ").projectId, "other");
  assert.throws(() => gcp.readGcpConfig("secret-key"), {
    message: "GCP_SERVICE_ACCOUNT_KEY is not valid JSON.",
  });
  assert.throws(() => gcp.readGcpConfig("{}"), /missing project_id/);
});

const reading = (value) => ({ latest: value, average: value });
const instance = (over = {}) => ({
  id: "1",
  name: "alpha",
  status: "RUNNING",
  zone: "zone-a",
  machineType: "n2d-highcpu-4",
  cpus: 4,
  memoryMb: 4096,
  externalIp: "",
  startedAt: hoursAgo(5),
  stoppedAt: "",
  startedBy: "Starter@example.org",
  cpuPercent: reading(3),
  memoryPercent: reading(null),
  egressBps: reading(5000),
  ingressBps: reading(9000),
  ...over,
});

test("idle means on for an hour and averaging under 1 Mbps out", () => {
  assert.equal(gcp.isIdle(instance()), true);
  assert.equal(gcp.isIdle(instance({ egressBps: reading(999_999) })), true);
  assert.equal(gcp.isIdle(instance({ egressBps: reading(1_000_000) })), false);
  // A quiet last five minutes does not make a busy hour idle.
  assert.equal(
    gcp.isIdle(instance({ egressBps: { latest: 0, average: 2e6 } })),
    false,
  );
  assert.equal(gcp.isIdle(instance({ startedAt: hoursAgo(1) })), false);
  // Off is not idle: there is nothing to remind anyone about.
  assert.equal(gcp.isIdle(instance({ status: "TERMINATED" })), false);
  assert.equal(gcp.isIdle(instance({ egressBps: reading(null) })), true);
});

const settings = {
  appUrl: "https://setu.example.test/",
  senderEmail: "sender@example.test",
  senderName: "Setu Team",
  replyTo: "",
};
const decode = (raw) => {
  const mime = Buffer.from(raw, "base64url").toString();
  const parts = [...mime.matchAll(/base64\r\n\r\n([\w+/=\r\n]+)/g)];
  return {
    headers: mime.split("\r\n\r\n")[0],
    text: Buffer.from(parts[0][1], "base64").toString(),
    html: Buffer.from(parts[1][1], "base64").toString(),
  };
};

test("the reminder lists only idle instances and goes to their starters too", () => {
  const { headers, text, html } = decode(
    email.buildIdleInstancesEmail(
      [
        instance(),
        instance({ name: "busy", egressBps: reading(5e6) }),
        instance({
          name: "<gamma>",
          startedBy: "bot@p.iam.gserviceaccount.com",
        }),
      ],
      "ops@example.org, starter@example.org",
      settings,
    ),
  );
  assert.match(headers, /^To: ops@example\.org\r?$/m);
  assert.match(headers, /^Cc: starter@example\.org\r?$/m);
  assert.match(
    text,
    /alpha\nn2d-highcpu-4 in zone-a\nOn for 5h 0m, started by/,
  );
  assert.match(text, /Egress 5 Kbps, ingress 9 Kbps/);
  assert.match(text, /https:\/\/setu\.example\.test\/cloud/);
  assert.doesNotMatch(text, /busy/);
  assert.match(html, /&lt;gamma&gt;/);
});

test("every night's reminder joins one conversation, whichever instances are idle", () => {
  const headers = ["alpha", "beta"].map(
    (name) =>
      decode(
        email.buildIdleInstancesEmail(
          [instance({ name })],
          "ops@example.org",
          settings,
        ),
      ).headers,
  );
  const line = (text, name) =>
    new RegExp(`^${name}: (.+?)\\r?$`, "m").exec(text)[1];
  for (const name of ["Subject", "In-Reply-To", "References"])
    assert.equal(line(headers[0], name), line(headers[1], name));
  assert.notEqual(
    line(headers[0], "Message-ID"),
    line(headers[1], "Message-ID"),
  );
});

test("no reminder when nothing is idle or nobody can receive it", () => {
  const build = (list, to) => email.buildIdleInstancesEmail(list, to, settings);
  assert.equal(build([], "ops@example.org"), null);
  assert.equal(
    build([instance({ egressBps: reading(5e6) })], "ops@example.org"),
    null,
  );
  assert.equal(build([instance({ startedBy: "" })], ""), null);
});

test("rates and uptimes read naturally", () => {
  assert.equal(format.formatBitRate(null), "No data");
  assert.equal(format.formatBitRate(41_000), "41 Kbps");
  assert.equal(format.formatBitRate(18_400_000), "18.4 Mbps");
  const now = Date.now();
  const uptime = (hours) =>
    format.formatUptime(new Date(now - hours * HOUR).toISOString(), now);
  assert.equal(uptime(0.2), "12m");
  assert.equal(uptime(2.5), "2h 30m");
  assert.equal(uptime(76), "3d 4h");
  assert.equal(format.formatUptime("", now), "");
});

test("only an administrator may read the instances", async (t) => {
  const calls = fakeGoogle(t);
  const signedInAs = (role) => {
    const query = {
      select: () => query,
      eq: () => query,
      single: async () => ({ data: { id: "u", role }, error: null }),
      maybeSingle: async () => ({ data: { id: "u", role }, error: null }),
    };
    return { from: () => query };
  };
  for (const role of ["user", "viewer", "approver"])
    await assert.rejects(cloud.getCloudInstances(signedInAs(role), "u"));
  assert.equal(calls.length, 0);
  // No key in the environment: the page explains instead of failing.
  assert.deepEqual(await cloud.getCloudInstances(signedInAs("admin"), "u"), {
    Configured: false,
    Instances: [],
  });
});
