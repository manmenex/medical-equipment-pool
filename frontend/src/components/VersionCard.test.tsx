import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { VersionCard, formatBuildTime } from "@/components/VersionCard";

// A plain function (not vi.fn) so vitest does not track the rejected promise.
type ServerVersion = { version: string; build_time: string };
let serverImpl: () => Promise<ServerVersion> = () => Promise.resolve({ version: "dev", build_time: "" });
const fetchServerVersion = { mockResolvedValue: (v: ServerVersion) => { serverImpl = () => Promise.resolve(v); }, mockFail: () => { serverImpl = () => Promise.reject(new Error("x")); } };
vi.mock("@/services/system", () => ({ fetchServerVersion: () => serverImpl() }));

const SHA_A = "a".repeat(7) + "1".repeat(33);
const SHA_B = "b".repeat(7) + "2".repeat(33);
const HINT = /แอปบนเครื่องนี้ยังเป็นตัวเก่า/;

function renderCard(props: { appVersion?: string; appBuildTime?: string }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <VersionCard {...props} />
    </QueryClientProvider>,
  );
}

describe("VersionCard", () => {
  beforeEach(() => fetchServerVersion.mockResolvedValue({ version: "dev", build_time: "" }));

  it("formats time in Buddhist era, Asia/Bangkok", () => {
    // 2026-12-02T03:04Z = 10:04 in Bangkok, year 2569
    const s = formatBuildTime("2026-12-02T03:04:05Z");
    expect(s).toContain("2569");
    expect(s).toContain("10:04");
    expect(formatBuildTime("")).toBe("-");
  });

  it("shows short SHA and no hint when versions match", async () => {
    fetchServerVersion.mockResolvedValue({ version: SHA_A, build_time: "2026-12-02T03:04:05Z" });
    renderCard({ appVersion: SHA_A, appBuildTime: "2026-12-02T03:04:05Z" });
    await waitFor(() => expect(screen.getAllByText("aaaaaaa")).toHaveLength(2));
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("shows the refresh hint when app and server differ", async () => {
    fetchServerVersion.mockResolvedValue({ version: SHA_B, build_time: "2026-12-02T03:04:05Z" });
    renderCard({ appVersion: SHA_A, appBuildTime: "2026-12-01T03:04:05Z" });
    expect(await screen.findByText(HINT)).toBeTruthy();
  });

  it("handles a missing version without a hint", async () => {
    fetchServerVersion.mockResolvedValue({ version: "dev", build_time: "" });
    renderCard({ appVersion: "", appBuildTime: "" });
    await waitFor(() => expect(screen.getAllByText("dev")).toHaveLength(2));
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("copes with the server version request failing", async () => {
    fetchServerVersion.mockFail();
    renderCard({ appVersion: SHA_A, appBuildTime: "" });
    expect(await screen.findByText(/ไม่ทราบ/)).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();
  });
});

describe("VersionCard force button", () => {
  it("shows the force button only on mismatch", async () => {
    fetchServerVersion.mockResolvedValue({ version: SHA_B, build_time: "" });
    renderCard({ appVersion: SHA_A, appBuildTime: "" });
    expect(await screen.findByText("บังคับอัปเดตแอป")).toBeTruthy();
  });
  it("hides it when versions match", async () => {
    fetchServerVersion.mockResolvedValue({ version: SHA_A, build_time: "" });
    renderCard({ appVersion: SHA_A, appBuildTime: "" });
    await waitFor(() => expect(screen.getAllByText("aaaaaaa")).toHaveLength(2));
    expect(screen.queryByText("บังคับอัปเดตแอป")).toBeNull();
  });
});
