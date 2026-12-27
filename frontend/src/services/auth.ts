import { api } from "@/services/api";
import { clearLocalPasskey } from "@/services/passkeys";
import { useAuthStore } from "@/store/authStore";
import type { UserProfile } from "@/types";

export async function login(identifier: string, password: string) {
  const resp = await api.post<{ access_token: string; expires_in: number }>("/auth/login", {
    identifier,
    password,
  });
  return resp.data;
}

export async function fetchMe(): Promise<UserProfile> {
  const resp = await api.get<UserProfile>("/auth/me");
  return resp.data;
}

export async function logout(): Promise<void> {
  await api.post("/auth/logout", undefined, { timeout: 8_000 });
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  // No user id: this endpoint only ever changes the caller's own password.
  // An Administrator resetting somebody else's is a different operation
  // (PATCH /users/{id}), with a different audit trail.
  const resp = await api.post<{ access_token?: string }>("/auth/change-password", {
    current_password: currentPassword,
    new_password: newPassword,
  });
  // D46: the change signed out every other device; the server re-issues this
  // device's session (new refresh cookie + access token).
  if (resp.data?.access_token) useAuthStore.getState().setAccessToken(resp.data.access_token);
}

// D46: sign the caller out on every device, this one included.
export async function revokeMySessions(): Promise<void> {
  await api.post("/auth/revoke-my-sessions");
  clearLocalPasskey(); // the server deleted all this user's passkeys
}
