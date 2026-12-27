import { afterEach, expect, it, vi } from "vitest";

import { loadProfile } from "@/hooks/useAuth";
import { fetchMe } from "@/services/auth";
import { useAuthStore } from "@/store/authStore";

vi.mock("@/services/auth", () => ({ fetchMe: vi.fn() }));

const token = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;

afterEach(() => {
  useAuthStore.setState({ accessToken: null, user: null });
});

it.each([
  ["keeps the profile of the signed-in user", token("u1"), true],
  ["keeps it when the token cannot be read", "opaque", true],
  ["drops a late profile after another user signed in", token("u2"), false],
  ["drops a late profile after a sign-out", null, false],
])("%s", async (_name, tokenAtAnswer, kept) => {
  useAuthStore.setState({ accessToken: token("u1"), user: null });
  let answer!: (v: never) => void;
  vi.mocked(fetchMe).mockReturnValue(new Promise((r) => (answer = r)));
  const result = loadProfile().then(
    () => true,
    () => false,
  );
  useAuthStore.setState({ accessToken: tokenAtAnswer });
  answer({ id: "u1" } as never);
  expect(await result).toBe(kept);
  expect(useAuthStore.getState().user?.id ?? null).toBe(kept ? "u1" : null);
});
