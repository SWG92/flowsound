import { test, expect } from "@playwright/test";

test("生产版断网时显示离线说明，恢复后回到原页面", async ({ page, context }) => {
  await page.goto("/settings");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect(page.getByText("数据与缓存", { exact: true })).toBeVisible();
  for (const clear of [false, true]) {
    if (clear) {
      await page.getByRole("button", { name: "清除缓存" }).click();
      await expect(page.getByText(/^缓存已清除/)).toBeVisible();
    }
    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.getByRole("heading", { name: "暂时无法连接" })).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
    await page.getByRole("link", { name: "重新加载" }).click();
    await expect(page.getByText("数据与缓存", { exact: true })).toBeVisible();
  }
});
