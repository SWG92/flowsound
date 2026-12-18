import { expect, test } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const songs = ["海 10", "海 2", "山", "屏蔽", "付费"].map((name, i) => ({
  id: i + 1, name, platform: i === 1 ? "qq" : "netease", platformId: String(i + 1),
  artists: [{ id: 1, name: "白云" }], album: { id: 1, name: "日落", picUrl: "" },
  duration: 180000, fee: i === 4 ? 1 : 0,
}));

test.beforeEach(async ({ page }) => {
  await page.context().route("**/api/music?**", (route) => route.fulfill({ json: [] }));
  await page.addInitScript((tracks) => {
    if (localStorage.getItem("flowsound_favorite_songs")) return;
    localStorage.setItem("flowsound_favorite_songs", JSON.stringify(tracks));
    localStorage.setItem("flowsound_history", JSON.stringify(tracks));
    localStorage.setItem("flowsound_blacklist", "[4]");
    localStorage.setItem("flowsound_play_counts", JSON.stringify({ 1: 1, 2: 9, 3: 2 }));
    localStorage.setItem("flowsound_pb_static", JSON.stringify({
      currentSong: { ...tracks[0], url: '/expired.wav' }, queue: [tracks[0]], queueIndex: 0,
    }));
  }, songs);
});

test("小屏收藏筛选、批量创建歌单、去重和少量歌曲移除后的搜索恢复", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/favorites");
  await expect(page.getByText("3 首 · 9 分钟")).toBeVisible();
  const query = page.getByLabel("搜索音乐库");
  await query.fill("海 白云 日落");
  await page.getByLabel("排序方式").selectOption("title");
  await expect(page.locator(".song-row").first()).toContainText("海 2");
  await button("批量选择").click();
  await button("全选").click();
  await page.screenshot({ path: test.info().outputPath("selection.png") });
  await expect(page.getByText("已选 2 首")).toBeVisible();
  await page.getByLabel("筛选平台").selectOption("qq");
  await expect(button("添加到歌单")).toBeDisabled();
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await page.getByRole("checkbox", { name: "选择 海 2" }).check();
  await button("添加到歌单").click();
  await page.getByLabel("新歌单名称").fill("晚风");
  await button("创建并添加").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await button("完成").click();
  await button("更多操作 海 2").click();
  await button("添加到歌单").click();
  await expect(page.getByRole("button", { name: /晚风.*已添加/ })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByLabel("筛选平台").selectOption("all");
  await button("批量选择").click();
  await button("全选").click();
  await button("添加到歌单").click();
  await page.getByRole("button", { name: /晚风.*添加 1 首/ }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.goto("/playlist");
  await button("晚风").click();
  await expect(page.locator(".song-row")).toHaveCount(2);
  await query.fill("10");
  await button("更多操作 海 10").click();
  await button("从歌单移除").click();
  await button("清除筛选").click();
  await expect(button("播放 海 2")).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("播放记录跨窗口更新排行，清空前确认并保留计数", async ({ page, context }) => {
  await page.goto("/history");
  await page.getByRole("button", { name: "最常播放" }).click();
  const first = page.locator(".song-row").first();
  await expect(first).toContainText("海 2");
  await expect(first).toContainText("9 次");
  const other = await context.newPage();
  await other.goto("/history");
  await expect(other.getByRole("button", { name: "清空记录" })).toBeVisible();
  await other.evaluate(() => localStorage.setItem("flowsound_play_counts", JSON.stringify({ 3: 17 })));
  await expect(first).toContainText("山");
  await expect(first).toContainText("17 次");
  await page.bringToFront();
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "清空记录" }).click();
  await expect(first).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "清空记录" }).click();
  await expect(page.getByText("还没有播放记录")).toBeVisible();
  await expect(other.getByText("还没有播放记录")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("flowsound_play_counts"))).toBe('{"3":17}');
});

test("批量加入队列去重，保存后已打开的歌单页即时同步", async ({ page, context }) => {
  await page.goto("/favorites");
  await page.getByRole("button", { name: "批量选择" }).click();
  await page.getByRole("button", { name: "全选" }).click();
  await page.getByRole("button", { name: "加入队列" }).click();
  const player = page.getByRole("region", { name: "播放控制" });
  await player.getByTitle("播放队列").click();
  const queue = page.getByRole("region", { name: "播放队列" });
  await expect(queue.getByRole("button", { name: /^播放队列歌曲/ })).toHaveCount(3);
  await queue.getByRole("button", { name: "关闭播放队列" }).click();
  const other = await context.newPage();
  await other.goto("/playlist");
  await expect(other.getByText("还没有歌单")).toBeVisible();
  await page.goto("/playlist");
  await player.getByTitle("播放队列").click();
  await queue.getByTitle("保存为歌单").click();
  await queue.getByRole("button", { name: "关闭播放队列" }).click();
  await expect(page.getByText("3 首可播放")).toBeVisible();
  await expect(other.getByText("3 首可播放")).toBeVisible();
});

test("按需加载歌曲信息、分享和评论，退出后仍可操作列表", async ({ page }) => {
  await page.goto("/favorites");
  const menu = page.getByRole("button", { name: "更多操作 海 10" });
  for (const [label, title] of [["歌曲信息", "歌曲信息"], ["分享", "分享歌曲"], ["查看评论", "评论"]]) {
    await menu.click();
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await expect(menu).toBeVisible();
});
