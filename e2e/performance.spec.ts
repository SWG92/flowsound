import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 800 } });

test("五千首收藏保持虚拟滚动，搜索后可定位末曲", async ({ page }, info) => {
  await page.addInitScript(() => {
    const songs = Array.from({ length: 5000 }, (_, i) => ({
      id: i + 1, name: "曲目 " + (i + 1), artists: [{ id: 3, name: "白云" }],
      album: { id: 1, name: "日落", picUrl: "" }, duration: 180000,
    }));
    localStorage.setItem("flowsound_favorite_songs", JSON.stringify(songs));
    localStorage.setItem("flowsound_pb_static", JSON.stringify({
      currentSong: { ...songs[0], url: "/expired.wav" }, queue: [songs[0]], queueIndex: 0,
    }));
  });
  await page.route("**/api/music?**", (route) => route.fulfill({ json: [] }));
  await page.goto("/favorites");
  await expect(page.getByRole("button", { name: "播放 曲目 1", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "展开播放器" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const stats = await page.evaluate(() => {
    const files = performance.getEntriesByType("resource")
      .filter((entry) => new URL(entry.name).pathname.endsWith(".js")) as PerformanceResourceTiming[];
    return { scripts: files.length, decodedJS: files.reduce((sum, f) => sum + f.decodedBodySize, 0),
      rows: document.querySelectorAll(".song-row").length };
  });
  console.log("收藏页首屏", stats);
  expect(stats.rows).toBeLessThan(50);
  await page.getByLabel("搜索音乐库").fill("白云 5000");
  await expect(page.locator(".song-row")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "播放 曲目 5000" })).toBeVisible();
  await page.setViewportSize({ width: 375, height: 740 });
  await page.screenshot({ path: info.outputPath("phone.png") });
});
