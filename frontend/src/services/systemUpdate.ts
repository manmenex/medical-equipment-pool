import { api } from "@/services/api";

export type UpdateState = "idle" | "queued" | "running" | "succeeded" | "failed";

export interface SystemUpdateStatus {
  running_version: string;
  available: { sha: string | null; checked_at: string | null } | null;
  status: {
    state: UpdateState;
    sha: string | null;
    started_at: string | null;
    finished_at: string | null;
    message: string | null;
  };
  request_pending: boolean;
  log: string[];
}

export async function fetchSystemUpdate(): Promise<SystemUpdateStatus> {
  const resp = await api.get<SystemUpdateStatus>("/admin/update");
  return resp.data;
}

export async function requestSystemUpdate(sha: string): Promise<SystemUpdateStatus> {
  const resp = await api.post<SystemUpdateStatus>("/admin/update", { sha });
  return resp.data;
}
