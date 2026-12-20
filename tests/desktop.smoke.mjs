import { test } from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { _electron as electron, expect } from "@playwright/test";

// 单独运行，避免普通单元测试启动桌面窗口或注册全局媒体键。
test("桌面版启动、窗口控制、版本号、批量创建歌单和播放面板", { timeout: 45000 }, async () => {
  const home = resolve("test-results", "desktop-" + Date.now());
  const executablePath = process.env.FLOWSOUND_TEST_EXE;
  const app = await electron.launch({
    executablePath,
    args: ["--user-data-dir=" + home, ...(executablePath ? [] : [resolve("desktop")])],
    timeout: 15000,
  });
  try {
    // 第一扇窗口是启动屏，等待内嵌服务与主窗。
    const main = () => app.windows().find((w) => w.url().startsWith("http://127.0.0.1:371"));
    await expect.poll(() => !!main(), { timeout: 18000 }).toBe(true);
    const page = main();
    await expect(page.getByRole("heading", { name: "发现音乐" })).toBeVisible();
    await expect(page.getByTitle("最小化", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "收起侧栏" }).click();
    await expect(page.locator(".fs-sidebar")).toHaveCSS("width", "72px");
    await page.getByRole("link", { name: "设置" }).click();
    await page.getByRole("button", { name: "展开侧栏" }).click();
    await expect(page.locator(".fs-sidebar")).toHaveCSS("width", "218px");
    await expect(page.getByText("桌面版", { exact: true })).toBeVisible();
    const { version } = JSON.parse(readFileSync(resolve("desktop/package.json"), "utf8"));
    await expect(page.getByText("当前版本 v" + version)).toBeVisible();
    await expect(page.getByRole("button", { name: "检查更新" })).toBeVisible();
    await page.screenshot({ path: resolve(home, "settings.png") });
    const song = { id: 73, name: "桌面测试曲", artists: [{ id: 1, name: "歌手" }],
      album: { id: 1, name: "专辑", picUrl: "" }, duration: 180000 };
    await page.route("**/api/music?**", (route) => route.fulfill({ json: [] }));
    await page.evaluate((track) => {
      localStorage.setItem("flowsound_favorite_songs", JSON.stringify([track]));
      localStorage.setItem("flowsound_pb_static", JSON.stringify({
        currentSong: { ...track, url: "/expired.wav" }, queue: [track], queueIndex: 0,
      }));
    }, song);
    await page.goto(new URL("/favorites", page.url()).href);
    await page.getByRole("button", { name: "批量选择" }).click();
    await page.getByRole("checkbox", { name: "选择 桌面测试曲" }).check();
    await page.getByRole("button", { name: "添加到歌单" }).click();
    await page.getByLabel("新歌单名称").fill("桌面测试歌单");
    await page.getByRole("button", { name: "创建并添加" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // 侧栏即时出现自建歌单快捷入口，点击直达该歌单详情；并同步落盘到 userData/library.json。
    const sidebarLink = page.locator(".fs-sidebar").getByRole("link", { name: /桌面测试歌单/ });
    await expect(sidebarLink).toBeVisible();
    await sidebarLink.click();
    await expect(page.getByRole("button", { name: "播放 桌面测试曲" })).toBeVisible();
    await expect.poll(() => {
      try {
        const disk = JSON.parse(readFileSync(resolve(home, "library.json"), "utf8"));
        return disk.flowsound_playlists?.includes("桌面测试歌单") ?? false;
      } catch { return false; }
    }, { timeout: 5000 }).toBe(true);
    const win = await app.browserWindow(page);
    const initial = await win.evaluate(w => w.getSize());
    await page.getByTitle("迷你播放器").click();
    const mini = page.getByRole("region", { name: "迷你播放" });
    await expect(mini).toContainText("桌面测试曲");
    await expect.poll(() => win.evaluate(w => ({ top: w.isAlwaysOnTop(), size: w.getSize(), resizable: w.isResizable() }))).toMatchObject({ top: true, resizable: false });
    await expect.poll(() => win.evaluate(w => w.getSize()[1])).toBeLessThan(130);
    await page.screenshot({ path: resolve(home, "mini.png") });
    await expect.poll(() => win.evaluate(w => w.isAlwaysOnTop())).toBe(true);
    await mini.getByTitle("恢复主窗口").click();
    // Windows 150% DPI 下 DIP 与物理像素往返可能有 1px 舍入误差。
    await expect.poll(async () => {
      const size = await win.evaluate(w => w.getSize());
      return Math.max(...size.map((n, i) => Math.abs(initial[i] - n)));
    }).toBeLessThanOrEqual(1);
    await expect.poll(() => win.evaluate(w => w.isAlwaysOnTop())).toBe(false);
    await page.getByTitle("均衡器", { exact: true }).click();
    await expect(page.getByRole("dialog", { name: "均衡器" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "展开播放器" }).click();
    await page.getByRole("button", { name: "全屏播放队列" }).click();
    await expect(page.getByRole("region", { name: "播放队列" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTitle("收起", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTitle("收起", { exact: true })).toHaveCount(0);
  } finally {
    await app.close();
  }
});
