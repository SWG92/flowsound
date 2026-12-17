import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

// 每个用例使用 Playwright 新建的独立上下文，备份文件也只在该上下文中下载。
test.use({ storageState: { cookies: [], origins: [] }, acceptDownloads: true });

const song = {
  id: 777, name: "测试收藏歌曲", artists: [{ id: 0, name: "测试歌手" }],
  album: { id: 0, name: "", picUrl: "" }, duration: 61000,
};
function backup(data: object) {
  return {
    name: "flowsound-test.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ magic: "flowsound-backup", ...data })),
  };
}

test("备份支持预览、取消、合并、重复导入和导出，收藏即时更新", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.goto("/settings");
  await expect(page.getByText(/当前：.*模式/)).toBeVisible();
  const file = backup({
    flowsound_favorite_songs: [song, song],
    flowsound_playlists: [{ id: "test-list", name: "测试歌单", songs: [song] }],
  });
  const input = page.getByLabel("选择 FlowSound 备份文件");
  const dialog = page.getByRole("dialog", { name: "预览导入" });
  await input.setInputFiles(file);
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("flowsound_favorite_songs"))).toBeNull();

  await input.setInputFiles(file);
  await dialog.getByRole("button", { name: "确认合并" }).click();
  await expect(page.getByText("已合并到本机音乐库")).toBeVisible();
  await expect(dialog).toBeHidden();
  await input.setInputFiles(file);
  await expect(dialog.getByRole("button", { name: "确认合并" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出", exact: true }).click();
  const exported = JSON.parse(await readFile(await (await download).path(), "utf8"));
  expect(exported.flowsound_favorite_songs).toEqual([song]);
  expect(exported.flowsound_playlists).toHaveLength(1);
  await page.getByRole("link", { name: "我喜欢的" }).click();
  await expect(page.getByText(song.name, { exact: true })).toBeVisible();
});

test("小屏下拒绝损坏备份，清理缓存保留收藏、歌词偏好和其他应用数据", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/settings");
  await expect(page.getByText(/当前：.*模式/)).toBeVisible();
  await page.evaluate((track) => {
    localStorage.setItem("flowsound_favorite_songs", JSON.stringify([track]));
    localStorage.setItem("flowsound_lyric_trans", "false");
    localStorage.setItem("another_app", "unrelated");
    localStorage.setItem("flowsound_daily_recommend", "{}");
  }, song);
  const input = page.getByLabel("选择 FlowSound 备份文件");
  await input.setInputFiles(backup({ flowsound_favorite_songs: [null] }));
  await expect(page.getByText(/备份内容有误/)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "关闭提示" }).click();
  await page.getByRole("button", { name: "清除缓存" }).click();
  await expect(page.getByText(/^缓存已清除/)).toBeVisible();
  expect(await page.evaluate(() => ({
    favorites: localStorage.getItem("flowsound_favorite_songs"),
    translation: localStorage.getItem("flowsound_lyric_trans"),
    other: localStorage.getItem("another_app"),
    daily: localStorage.getItem("flowsound_daily_recommend"),
  }))).toEqual({ favorites: JSON.stringify([song]), translation: "false", other: "unrelated", daily: null });
});
