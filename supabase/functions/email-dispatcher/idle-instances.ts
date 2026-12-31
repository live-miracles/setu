import { formatBitRate, formatUptime } from "../_shared/cloud-format.ts";
import { isIdle, type CloudInstance } from "../_shared/gcp.ts";
import {
  buildMimeMessage,
  type EmailSettings,
  escapeHtml,
  threadingFor,
  toBase64Url,
} from "./format.ts";

/**
 * The nightly reminder about instances that are on but idle, or null when there
 * is nothing to say or nobody to tell. It goes to the configured recipients and
 * to whoever started an idle instance, since they can turn it off.
 */
export function buildIdleInstancesEmail(
  instances: CloudInstance[],
  configuredRecipients: string,
  settings: Pick<
    EmailSettings,
    "appUrl" | "senderEmail" | "senderName" | "replyTo"
  >,
  now = Date.now(),
): string | null {
  const idle = instances.filter((instance) => isIdle(instance, now));
  const starters = idle
    .map((instance) => instance.startedBy)
    // A schedule or script starts instances as a service account: no mailbox.
    .filter((email) => !email.endsWith("gserviceaccount.com"));
  const recipients = [
    ...new Set(
      [...configuredRecipients.split(","), ...starters]
        .map((email) => email.trim().toLowerCase())
        .filter((email) => /^[^\s@,<>]+@[^\s@,<>]+$/.test(email)),
    ),
  ];
  if (!idle.length || !recipients.length) return null;

  // Named first, so the inbox preview shows them: the subject cannot.
  const names = idle.map(({ name }) => name).join(", ");
  const intro =
    "These Google Cloud instances are on but sent less than 1 Mbps on average over the last hour. Please shut them down if you are not using them.";
  const blocks = idle.map((instance) => ({
    name: instance.name,
    lines: [
      `${instance.machineType} in ${instance.zone}`,
      `On for ${formatUptime(instance.startedAt, now) || "an unknown time"}${instance.startedBy ? `, started by ${instance.startedBy}` : ""}`,
      `Egress ${formatBitRate(instance.egressBps.average)}, ingress ${formatBitRate(instance.ingressBps.average)}`,
      `CPU ${instance.cpuPercent.average === null ? "no data" : `${Math.round(instance.cpuPercent.average)}%`}`,
    ],
  }));
  const origin = settings.appUrl.trim().replace(/\/$/, "");
  const url = origin ? `${origin}/cloud` : "";

  return toBase64Url(
    buildMimeMessage({
      from: { name: settings.senderName, email: settings.senderEmail },
      to: recipients[0],
      cc: recipients.slice(1),
      replyTo: settings.replyTo,
      // Gmail keeps the nightly emails in one conversation only while the subject
      // never changes and they all reference the same id, as for a request.
      subject: "Cloud instances left on",
      threading: threadingFor(
        {
          id: crypto.randomUUID(),
          recipient: recipients[0],
          payload: { targetId: "idle-instances" },
          attempts: 0,
        },
        settings.senderEmail,
      ),
      text: [
        `Left on: ${names}`,
        "Namaskaram,",
        intro,
        ...blocks.map(({ name, lines }) => [name, ...lines].join("\n")),
        ...(url ? [`Open in Setu (admins): ${url}`] : []),
        `Pranam,\n${settings.senderName}`,
      ].join("\n\n"),
      html:
        `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:22px;color:#1a1a1a;">` +
        `<p><strong>Left on: ${escapeHtml(names)}</strong></p><p>Namaskaram,</p><p>${intro}</p>` +
        blocks
          .map(
            ({ name, lines }) =>
              `<p><strong>${escapeHtml(name)}</strong><br>${lines.map(escapeHtml).join("<br>")}</p>`,
          )
          .join("") +
        (url
          ? `<p><a href="${escapeHtml(url)}">Open in Setu</a> (admins)</p>`
          : "") +
        `<p>Pranam,<br>${escapeHtml(settings.senderName)}</p></div>`,
      boundary: `setu-${crypto.randomUUID()}`,
    }),
  );
}
