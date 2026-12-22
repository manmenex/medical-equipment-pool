import { expect, test, type Page } from "@playwright/test";

import {
  USERS,
  WARD_1,
  WARD_2,
  ackStaleIfShown,
  apiContext,
  apiLogin,
  bcm,
  dispatchByBcm,
  equipmentStatus,
  expectSavedLocally,
  goOffline,
  goOnline,
  goTo,
  loginAndWaitForSnapshot,
  receiveByBcm,
  transactionsFor,
} from "./support/helpers";

// Owner 2026-12-22: "received, but the app says it is not received yet" and "really out,
// but the app says already received". Each drill reproduces one way a screen could work
// from outdated data. Local rehearsal on throwaway SQLite, synthetic data.

const DISPATCHED = /^✓ BCM/;

async function scan(page: Page, code: string): Promise<void> {
  await page.getByLabel("รหัส BCM").fill(code);
  await page.getByLabel("รหัส BCM").press("Enter");
}

test("i: saved online, then the network drops at once -> offline forms know the new state", async ({ browser }) => {
  const code = bcm(31);
  const context = await browser.newContext();
  const page = await context.newPage();
  const api = await apiContext();
  const token = await apiLogin(api, USERS.admin);
  await loginAndWaitForSnapshot(page, USERS.poolA);

  await dispatchByBcm(page, code);
  await expect(page.getByText(DISPATCHED)).toBeVisible();
  await goOffline(context, page);
  await receiveByBcm(page, code); // really out: must be found
  await expectSavedLocally(page);

  await goOnline(context);
  await expect.poll(() => equipmentStatus(api, token, code), { timeout: 40_000 }).toBe("available_at_pool");
  await expect(page.getByText(/รอส่ง \d+ รายการ/)).toHaveCount(0);

  await goOffline(context, page);
  await dispatchByBcm(page, code, WARD_2); // received and sent: must be dispatchable
  await expectSavedLocally(page);
  await goOnline(context);
  await expect.poll(() => equipmentStatus(api, token, code), { timeout: 40_000 }).toBe("issued_to_ward");
  expect(await transactionsFor(api, token, code)).toHaveLength(2);
  await context.close();
});

test("j: received and dispatched again on another phone -> this phone receives the new dispatch", async ({ browser }) => {
  const code = bcm(32);
  const [ctxA, ctxB] = [await browser.newContext(), await browser.newContext()];
  const [a, b] = [await ctxA.newPage(), await ctxB.newPage()];
  const api = await apiContext();
  const token = await apiLogin(api, USERS.admin);
  await loginAndWaitForSnapshot(a, USERS.poolA);
  await loginAndWaitForSnapshot(b, USERS.poolB);
  await dispatchByBcm(a, code);
  await expect(a.getByText(DISPATCHED)).toBeVisible();

  // B opens the receipt page and looks at another device: its open list is now remembered.
  await goTo(b, "รับคืน");
  await b.getByLabel("ค้นหาหอผู้ป่วย").fill(WARD_1);
  await b.getByRole("listbox").getByRole("button", { name: WARD_1, exact: true }).click();
  await expect(b.getByText(/เครื่องที่ค้างอยู่ Drill Ward 1 \([1-9]/)).toBeVisible();

  await receiveByBcm(a, code);
  await expect(a.getByText(DISPATCHED)).toBeVisible();
  await dispatchByBcm(a, code, WARD_2);
  await expect(a.getByText(DISPATCHED)).toBeVisible();

  await ackStaleIfShown(b);
  await scan(b, code);
  await expect(b.getByRole("button", { name: `แก้ไข ${code}` })).toBeVisible();
  await b.getByLabel("ชื่อผู้ส่งคืน").fill("Drill Sender");
  await b.getByRole("button", { name: /^ยืนยันการรับคืน \(1 เครื่อง\)$/ }).click();
  await expect(b.getByText(DISPATCHED)).toBeVisible();
  expect(await equipmentStatus(api, token, code)).toBe("available_at_pool");
  await ctxA.close();
  await ctxB.close();
});

test("k: back online with a receipt still unsent -> dispatching at once never says 'not received'", async ({ browser }) => {
  const code = bcm(33);
  const context = await browser.newContext();
  const page = await context.newPage();
  const api = await apiContext();
  const token = await apiLogin(api, USERS.admin);
  await loginAndWaitForSnapshot(page, USERS.poolA);
  await dispatchByBcm(page, code);
  await expect(page.getByText(DISPATCHED)).toBeVisible();
  await page.reload(); // fresh reference data for the offline receipt
  await page.waitForTimeout(2_000);
  await goOffline(context, page);
  await receiveByBcm(page, code);
  await expectSavedLocally(page);

  // A slow line: sending the queued receipt takes a few seconds.
  await context.route("**/api/v1/sync/operations", async (route) => {
    await new Promise((r) => setTimeout(r, 3_000));
    await route.continue();
  });
  await goTo(page, "เบิกจ่าย");
  await goOnline(context);
  await page.waitForTimeout(700); // the page is in online mode, the queue is still on its way
  await expect(page.getByText("รอส่ง 1 รายการ")).toBeVisible();
  await scan(page, code);
  await expect(page.getByRole("button", { name: `แก้ไข ${code}` })).toBeVisible();
  await expect(page.getByText(/ยังไม่รับคืน/)).toHaveCount(0);
  await context.close();
});
