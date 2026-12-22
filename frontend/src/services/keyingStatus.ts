import { api } from "@/services/api";

// D34: read-only keying status reported back by the external keying tool.
export type KeyingStatusValue = "pending" | "keyed" | "failed" | "manual" | "skipped" | "cancelled";
export interface KeyingBadgeData {
  status: KeyingStatusValue;
  nsmart_ref?: string | null;
  message?: string | null;
  keyed_at?: string | null;
  superseded_keyed?: boolean;
}
export interface TransactionKeying {
  dispatch: KeyingBadgeData | null;
  receipt: KeyingBadgeData | null;
}
export type KeyingMap = Record<string, TransactionKeying>;

export async function getKeyingStatus(transactionIds: string[]): Promise<KeyingMap> {
  const res = await api.get<{ items: KeyingMap }>("/keying-status", {
    params: { transaction_ids: transactionIds.join(",") },
  });
  return res.data.items;
}
