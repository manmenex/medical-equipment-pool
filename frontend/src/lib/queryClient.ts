import { QueryClient } from "@tanstack/react-query";

// Shared so logout can wipe cached server data (PR25E S1; design section 12).
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      // Must be >= the persister maxAge (24h) or restored queries are garbage-collected.
      gcTime: 24 * 60 * 60_000,
      refetchOnWindowFocus: false,
      // staleTime stays 0 (default) for every transactional/status key.
    },
  },
});

// Reference data changes rarely (admin edits invalidate these keys).
// None of these carry HN.
for (const key of ["wards", "categories", "departments", "users"]) {
  queryClient.setQueryDefaults([key], { staleTime: 5 * 60_000 });
}
