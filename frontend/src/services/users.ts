import { api } from "@/services/api";
import type { Role } from "@/types";

export interface ManagedUser {
  id: string;
  employee_code: string;
  full_name: string;
  email: string | null;
  role: Role;
  is_active: boolean;
  passkey_count?: number; // D48: count only
}

export interface CreateUserInput {
  employee_code: string;
  full_name: string;
  email: string | null;
  password: string;
  role_name: Role;
}

export interface PasswordResetResult {
  employee_code: string;
  temporary_password: string;
}

// Administrator-only; the backend is the authority (403 otherwise).
export async function listUsers(): Promise<ManagedUser[]> {
  return (await api.get<ManagedUser[]>("/users")).data;
}

export async function createUser(input: CreateUserInput): Promise<ManagedUser> {
  return (await api.post<ManagedUser>("/users", input)).data;
}

export async function updateUser(
  id: string,
  patch: { role_name?: Role; is_active?: boolean; email?: string | null; full_name?: string },
): Promise<ManagedUser> {
  return (await api.patch<ManagedUser>(`/users/${id}`, patch)).data;
}

// D46: sign the user out on every device (administrator only).
export async function revokeUserSessions(id: string): Promise<void> {
  await api.post(`/users/${id}/revoke-sessions`);
}

export async function resetUserPassword(id: string): Promise<PasswordResetResult> {
  return (await api.post<PasswordResetResult>(`/users/${id}/reset-password`)).data;
}
