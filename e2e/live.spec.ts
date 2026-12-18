import { expect, test } from "@playwright/test";

// 仅在 FLOWSOUND_LIVE=1 时启用。验证公开服务此刻的可用性，日常回归不依赖外部网络。
test("在线榜单与三源搜索，浏览器实际解码和播放", async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.addInitScript(() => localStorage.setItem("flowsound_volume", "0"));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  const player = page.getByRole("region", { name: "播放控制" });
  const progress = player.getByRole("slider", { name: "播放进度" });
  const pause = player.getByRole("button", { name: "暂停", exact: true });
  const expectPlayback = async () => {
    await expect(pause).toBeVisible({ timeout: 25000 });
    await expect.poll(async () => Number(await progress.inputValue()), { timeout: 10000 }).toBeGreaterThan(1);
    await pause.click();
  };
  await expect(page.locator(".chart-sleeve img")).toHaveCount(3, { timeout: 20000 });
  await page.getByRole("button", { name: "播放全部", exact: true }).click();
  await expectPlayback();
  await page.screenshot({ path: info.outputPath("home.png"), animations: "disabled" });
  await player.getByRole("button", { name: "展开播放器" }).click();
  const artwork = page.locator(".stage-cover img");
  await expect(artwork).toBeVisible();
  await expect.poll(() => artwork.evaluate((img: HTMLImageElement) => img.complete ? img.naturalWidth : 0)).toBeGreaterThan(0);
  await artwork.evaluate((img: HTMLImageElement) => img.decode());
  await page.screenshot({ path: info.outputPath("full-online.png"), animations: "disabled" });
  await page.getByTitle("收起", { exact: true }).click();
  const sources = ["netease", "qq", "kugou"].map((platform) => page.waitForResponse((r) => {
    const q = new URL(r.url()).searchParams;
    return q.get("fn") === "search" && q.get("platform") === platform && q.get("keywords") === "晴天";
  }));
  const input = page.getByRole("combobox");
  await input.fill("晴天");
  await input.press("Enter");
  const results = await Promise.all(sources);
  if (results.some((r) => !r.ok())) {
    const retried = results.map((r) => r.ok() ? r : page.waitForResponse(r.url()));
    await page.getByRole("button", { name: "重试", exact: true }).click();
    results.splice(0, results.length, ...await Promise.all(retried));
  }
  for (const response of results) {
    expect.soft(response.status(), response.url()).toBe(200);
    if (response.ok()) {
      const data = await response.json();
      const platform = new URL(response.url()).searchParams.get("platform");
      console.log(platform, data.songs.length, data.limited ? "联想结果" : "常规搜索");
      expect.soft(data.songs.length, response.url()).toBeGreaterThan(0);
      if (data.limited) await expect(page.getByText(/暂时只显示联想结果/)).toBeVisible();
    }
  }
  await expect(page.locator(".song-row").first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("search.png"), animations: "disabled" });
  await page.getByRole("button", { name: "酷狗", exact: true }).click();
  const row = page.locator(".song-row").filter({ hasText: "酷狗" }).first();
  await expect(row).toBeVisible({ timeout: 15000 });
  const song = page.waitForResponse((r) => {
    const q = new URL(r.url()).searchParams;
    return q.get("fn") === "song/url" && q.get("platform") === "kugou";
  });
  await row.getByRole("button", { name: /^播放 / }).click();
  expect((await (await song).json()).data[0].url).toBeTruthy();
  await expectPlayback();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: info.outputPath("mobile.png"), animations: "disabled" });
  expect(errors).toEqual([]);
});
