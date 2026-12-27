import { useQuery } from "@tanstack/react-query";

import { readLatestJobLocal, type LatestJobKind, type LatestJobLocal } from "@/lib/latestJobLocal";
import { api } from "@/services/api";
import { useAuthStore } from "@/store/authStore";

/**
 * The caller's own latest job (ward + contact name + time) in the current shift.
 * Online: the server answer. Offline / on error: the last job submitted on this device.
 */
export function useLatestJob(kind?: LatestJobKind): LatestJobLocal | null {
  const userId = useAuthStore((s) => s.user?.id);
  const q = useQuery({
    queryKey: ["latest-job", kind, userId],
    queryFn: async () =>
      (await api.get<{ ward_id: string; ward_name: string; contact_name: string | null; at: string } | null>("/me/latest-job", { params: { kind } })).data ?? null,
    enabled: !!kind && !!userId,
    staleTime: 15_000,
    refetchOnMount: "always",
    retry: false,
  });
  if (!kind) return null;
  if (q.isSuccess) return q.data;
  return readLatestJobLocal(userId, kind);
}
