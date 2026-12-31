import { type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { isIdle, listInstances, readGcpConfig } from "../_shared/gcp.ts";
import { requireAdmin, type Row } from "./core.ts";

// The Google Cloud instances, on or off, read live on every request.
// Administrators only: names, addresses and who started what are not for members.
export async function getCloudInstances(
  client: SupabaseClient,
  userId: string,
): Promise<{ Configured: boolean; Instances: Row[] }> {
  await requireAdmin(client, userId);
  const config = readGcpConfig(
    Deno.env.get("GCP_SERVICE_ACCOUNT_KEY"),
    Deno.env.get("GCP_PROJECT_ID"),
  );
  if (!config) return { Configured: false, Instances: [] };
  const instances = await listInstances(config);
  return {
    Configured: true,
    Instances: instances.map((instance) => ({
      Id: instance.id,
      Name: instance.name,
      Status: instance.status,
      Zone: instance.zone,
      MachineType: instance.machineType,
      Cpus: instance.cpus,
      MemoryMb: instance.memoryMb,
      ExternalIp: instance.externalIp,
      StartedAt: instance.startedAt,
      StoppedAt: instance.stoppedAt,
      StartedBy: instance.startedBy,
      Idle: isIdle(instance),
      CpuPercent: instance.cpuPercent,
      MemoryPercent: instance.memoryPercent,
      EgressBps: instance.egressBps,
      IngressBps: instance.ingressBps,
    })),
  };
}
