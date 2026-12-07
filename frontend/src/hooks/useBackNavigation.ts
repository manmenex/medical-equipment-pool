import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { backFallbackPath } from "@/lib/backNavigation";

/** `goBack`: history -1 when in-app history exists, else the parent route. */
export function useBackNavigation() {
  const location = useLocation();
  const navigate = useNavigate();
  const fallback = backFallbackPath(location.pathname);
  const goBack = useCallback(() => {
    if (location.key !== "default") navigate(-1);
    else if (fallback) navigate(fallback, { replace: true });
  }, [location.key, fallback, navigate]);
  return { isSubPage: fallback !== null, goBack };
}
