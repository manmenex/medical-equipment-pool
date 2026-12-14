import { useQuery } from "@tanstack/react-query";

import { api } from "@/services/api";

export type WardSuggestionKind = "dispatch" | "receipt";
export interface WardSuggestion {
  ward_id: string;
  name: string;
  reason: "next" | "frequent" | "neighbour";
}

/** Smart ward chips for the caller (read-only). Empty while loading, offline, on error or without a kind. */
export function useWardSuggestions(kind?: WardSuggestionKind): WardSuggestion[] {
  const q = useQuery({
    queryKey: ["ward-suggestions", kind],
    queryFn: async () => (await api.get<WardSuggestion[]>("/wards/suggestions", { params: { kind } })).data,
    enabled: !!kind,
    staleTime: 15_000,
    refetchOnMount: "always",
    retry: false,
  });
  return q.data ?? [];
}
