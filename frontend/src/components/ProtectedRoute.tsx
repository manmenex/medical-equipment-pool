import { useEffect, type PropsWithChildren } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { useAuth } from "@/hooks/useAuth";
import { canWorkExpired, useAuthStore } from "@/store/authStore";

// The one page a user with a forced password change is allowed to reach.
// Exempting it is what stops the guard below from redirecting to itself
// forever.
export const CHANGE_PASSWORD_PATH = "/change-password";

export function ProtectedRoute({ children }: PropsWithChildren) {
  const accessToken = useAuthStore((s) => s.accessToken);
  const expiredAt = useAuthStore((s) => s.sessionExpiredAt ?? null);
  const logout = useAuthStore((s) => s.logout);
  const { user } = useAuth();
  const location = useLocation();

  // D63: an expired session keeps working offline for a limited time only.
  useEffect(() => {
    if (expiredAt === null) return;
    const check = () => {
      if (!canWorkExpired(expiredAt)) logout();
    };
    check();
    const timer = setInterval(check, 60_000);
    return () => clearInterval(timer);
  }, [expiredAt, logout]);

  if (!accessToken || (expiredAt !== null && !canWorkExpired(expiredAt))) {
    return <Navigate to="/login" replace />;
  }

  // `user` is null while the profile is still loading. Redirecting then
  // would send every authenticated user through the change-password screen
  // on every cold load, so the guard waits for a profile it has actually
  // seen. This is a usability guard, not a security boundary: the backend
  // is what decides whether a password is acceptable, and it re-checks the
  // current password on every change regardless of what this renders.
  if (user?.must_change_password && location.pathname !== CHANGE_PASSWORD_PATH) {
    return <Navigate to={CHANGE_PASSWORD_PATH} replace />;
  }

  return <>{children}</>;
}
