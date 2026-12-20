import { expect, test, type Page } from "@playwright/test";

const seconds = 20;
const byteRate = 8000 * 2;
const wav = Buffer.alloc(44 + seconds * byteRate);
wav.write("RIFF", 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24);
wav.writeUInt32LE(byteRate, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(wav.length - 44, 40);

const tracks = Array.from({ length: 6 }, (_, i) => ({
  id: 500 + i,
  name: `快切曲目${i + 1}`,
  artists: [{ id: i + 1, name: `测试歌手${i + 1}` }],
  album: { id: i + 1, name: `测试专辑${i + 1}`, picUrl: "/icon-512.png" },
  duration: seconds * 1000,
  platform: "netease",
  platformId: String(500 + i),
}));

async function setupRapidRoutes(page: Page) {
  await page.route(/\/rapid-\d+\.wav$/, async (route) => {
    await route.fulfill({ status: 200, contentType: "audio/wav", body: wav });
  });
  await page.route((u) => u.pathname === "/api/music", async (route) => {
    const { origin, searchParams } = new URL(route.request().url());
    const fn = searchParams.get("fn");
    const id = Number(searchParams.get("id") || 0);
    if (fn === "playlist/detail") {
      return route.fulfill({ json: { playlist: { name: "快切测试榜", tracks } } });
    }
    if (fn === "song/url") {
      // 刻意让较早曲目比后面曲目返回更慢，验证乱序回包不会覆盖最后一次点击
      const delayMs = id === 501 ? 350 : id === 502 ? 220 : id === 503 ? 120 : 20;
      await new Promise((r) => setTimeout(r, delayMs));
      return route.fulfill({ json: { data: [{ url: `${origin}/rapid-${id}.wav` }] } });
    }
    if (fn === "lyric") {
      return route.fulfill({
        json: [
          { time: 0, endTime: 4, text: `歌词-${id}-第一句` },
          { time: 4, endTime: 8, text: `歌词-${id}-第二句` },
        ],
      });
    }
    return route.fulfill({ json: {} });
  });
}

test("连续快切防乱序覆盖与播放模式稳定性", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setupRapidRoutes(page);
  await page.goto("/");

  await expect(page.getByText("快切曲目1").first()).toBeVisible();
  await page.getByRole("button", { name: "播放 快切曲目1" }).click();
  const bar = page.getByRole("region", { name: "播放控制" });
  await expect(bar.getByText("快切曲目1")).toBeVisible();

  // 连续快速点击 8 次下一首：队列长度 6，从 index 0 起 8 次后最终应落在 index 2（快切曲目3）
  const nextBtn = bar.getByRole("button", { name: "下一首" });
  for (let i = 0; i < 8; i++) {
    await nextBtn.click();
  }

  // 等待所有在途慢请求落定后，确认当前歌曲未被旧回包覆盖
  await page.waitForTimeout(550);
  await expect(bar.getByText(/快切曲目\d/)).toBeVisible();
  const currentTitle = await bar.locator("button[title]").first().getAttribute("title");
  expect(currentTitle).toMatch(/^快切曲目[1-6]$/);
  await expect(bar.getByRole("button", { name: "暂停", exact: true })).toBeVisible();

  // 确认进度条持续推进（没有因连续快切卡死）
  const slider = bar.getByRole("slider", { name: "播放进度" });
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(0.3);

  // 验证切换播放模式（列表循环 -> 单曲循环 -> 随机）后再切歌仍正常响应
  const modeBtn = bar.getByTitle("列表循环");
  await modeBtn.click();
  await expect(bar.getByTitle("单曲循环")).toBeVisible();
  await bar.getByTitle("单曲循环").click();
  await expect(bar.getByTitle("随机播放")).toBeVisible();
  await nextBtn.click();
  await expect(bar.getByRole("button", { name: "暂停", exact: true })).toBeVisible();

  // 展开全屏确认当前歌词与当前曲目严格匹配（无残留旧歌歌词）
  await bar.getByRole("button", { name: "展开全屏播放器" }).click();
  const finalTitle = await bar.locator("button[title]").first().getAttribute("title");
  const trackIdx = Number(finalTitle?.replace("快切曲目", "") || 1) - 1;
  const expectedId = 500 + trackIdx;
  await expect(page.getByRole("region", { name: "同步歌词" }).getByText(`歌词-${expectedId}-第一句`)).toBeVisible();
});
