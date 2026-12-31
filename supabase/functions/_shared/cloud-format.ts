// How a cloud instance's numbers read, the same on the Cloud page and in the
// idle-instance email. No imports, so both the browser and Deno can load it.

/** Network speed in decimal units, as Google and speed tests show it. */
export function formatBitRate(bitsPerSecond: number | null): string {
  if (bitsPerSecond === null) return "No data";
  if (bitsPerSecond >= 1_000_000)
    return `${(bitsPerSecond / 1_000_000).toFixed(1)} Mbps`;
  return `${Math.round(bitsPerSecond / 1000)} Kbps`;
}

/** The two largest units: "3d 4h", "2h 5m", "12m". */
export function formatUptime(startedAt: string, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(startedAt)) / 60_000);
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 60) return `${Math.max(0, minutes)}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
