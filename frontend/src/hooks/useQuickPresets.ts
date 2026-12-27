import { useQuery } from "@tanstack/react-query";

import { canManageQuickPresets, useAuth } from "@/hooks/useAuth";
import { DEFAULT_CORRECTION_REASONS, fetchQuickPresets } from "@/services/quickPresets";

export const QUICK_PRESETS_KEY = ["quick-presets"] as const;

/** Server-side shared presets. Falls back to the built-in defaults while loading, offline or on error. */
export function useQuickPresets() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: QUICK_PRESETS_KEY, queryFn: fetchQuickPresets, staleTime: 60_000, retry: false });
  return {
    wardIds: q.data?.ward_ids ?? [],
    reasons: q.data?.correction_reasons ?? DEFAULT_CORRECTION_REASONS,
    canEdit: canManageQuickPresets(user),
  };
}
