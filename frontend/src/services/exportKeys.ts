import { api } from "@/services/api";

export interface ExportKey {
  id: string;
  name: string;
  key_prefix: string;
  scope_hn: boolean;
  scope_keying_report?: boolean;
  scope_nsmart_sync?: boolean;
  created_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
}
export interface ExportKeyCreated extends ExportKey {
  key: string;
}

export async function listExportKeys(): Promise<ExportKey[]> {
  return (await api.get<ExportKey[]>("/export-keys")).data;
}
export async function createExportKey(
  name: string,
  scope_hn: boolean,
  scope_keying_report = false,
  scope_nsmart_sync = false,
): Promise<ExportKeyCreated> {
  return (
    await api.post<ExportKeyCreated>("/export-keys", { name, scope_hn, scope_keying_report, scope_nsmart_sync })
  ).data;
}
export async function revokeExportKey(id: string): Promise<ExportKey> {
  return (await api.post<ExportKey>(`/export-keys/${id}/revoke`)).data;
}
