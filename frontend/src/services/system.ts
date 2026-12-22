import { api } from "@/services/api";

export interface HealthAlert {
  code: string;
  severity: "warning" | "error" | string;
  message_th: string;
  since: string | null;
}

export interface ServerVersion {
  version: string;
  build_time: string;
}

export async function fetchServerVersion(): Promise<ServerVersion> {
  const resp = await api.get<ServerVersion>("/version");
  return resp.data;
}

export async function fetchHealthAlerts(): Promise<HealthAlert[]> {
  const resp = await api.get<HealthAlert[]>("/system/health-alerts");
  return resp.data;
}
