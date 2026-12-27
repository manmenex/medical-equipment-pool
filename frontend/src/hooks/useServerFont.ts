import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { applyDeviceFont, normalize, saveDeviceFont } from "@/lib/deviceFont";
import { fetchFontPreference } from "@/services/preferences";
import { useAuthStore } from "@/store/authStore";

/** After login, apply the account's saved font; localStorage stays the offline cache. */
export function useServerFont() {
  const authed = Boolean(useAuthStore((s) => s.accessToken));
  const query = useQuery({
    queryKey: ["device-font-server"],
    queryFn: fetchFontPreference,
    enabled: authed,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
  useEffect(() => {
    if (query.data) {
      const pref = normalize(query.data);
      applyDeviceFont(pref);
      saveDeviceFont(pref);
    }
  }, [query.data]);
}
