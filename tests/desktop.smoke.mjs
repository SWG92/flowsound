import { test } from "node:test";
import { resolve } from "node:path";
import { _electron as electron, expect } from "@playwright/test";

// 单独运行，避免普通单元测试启动桌面窗口或注册全局媒体键。
test("桌面端内嵌服务启动、窗口控制桥与设置页", { timeout: 45000 }, async () => {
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
    await page.getByRole("link", { name: "设置" }).click();
    await expect(page.getByText("桌面版", { exact: true })).toBeVisible();
    await expect(page.getByText(/当前版本 v\d+\.\d+\.\d+/)).toBeVisible();
    await expect(page.getByRole("button", { name: "检查更新" })).toBeVisible();
    await page.screenshot({ path: resolve(home, "settings.png") });
  } finally {
    await app.close();
  }
});
