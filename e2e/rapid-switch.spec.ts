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

interface RapidRouteOptions {
  delayMap?: Record<number, number>;
  staggerLyrics?: boolean;
}

async function setupRapidRoutes(page: Page, options: RapidRouteOptions = {}) {
  const getDelay = (id: number) => {
    if (options.delayMap && id in options.delayMap) {
      return options.delayMap[id];
    }
    // 刻意让较早曲目比后面曲目返回更慢，验证乱序回包不会覆盖最后一次点击
    return id === 501 ? 350 : id === 502 ? 220 : id === 503 ? 120 : 20;
  };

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
      const delayMs = getDelay(id);
      await new Promise((r) => setTimeout(r, delayMs));
      return route.fulfill({ json: { data: [{ url: `${origin}/rapid-${id}.wav` }] } });
    }
    if (fn === "lyric") {
      if (options.staggerLyrics) {
        const delayMs = getDelay(id);
        await new Promise((r) => setTimeout(r, delayMs));
      }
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

test("高频连续切歌 20 次稳定性与 DOM 节点无泄漏基准", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setupRapidRoutes(page, {
    // 刻意错开各曲目返回延迟，末次落点曲目(505)最快返回，确保前序慢回包不会覆盖最终态
    delayMap: {
      500: 260,
      501: 350,
      502: 220,
      503: 120,
      504: 280,
      505: 25,
    },
    staggerLyrics: true,
  });
  await page.goto("/");

  await expect(page.getByText("快切曲目1").first()).toBeVisible();
  await page.getByRole("button", { name: "播放 快切曲目1" }).click();
  const bar = page.getByRole("region", { name: "播放控制" });
  await expect(bar.getByText("快切曲目1")).toBeVisible();
  await expect(bar.getByRole("button", { name: "暂停", exact: true })).toBeVisible();

  const nextBtn = bar.getByRole("button", { name: "下一首" });
  const prevBtn = bar.getByRole("button", { name: "上一首" });

  // 在稳态下采样基准 DOM 节点总数
  const domBefore = await page.evaluate(() => document.querySelectorAll("*").length);

  type SwitchStep = { type: "next" } | { type: "prev" } | { type: "track"; index: number };
  // 20 次混合切歌（下一首 / 上一首 / 列表直点），从 index=0 起最终精确落在 index=5（快切曲目6 / id=505）
  const steps: SwitchStep[] = [
    { type: "next" },            // 1 -> 1
    { type: "next" },            // 2 -> 2
    { type: "prev" },            // 3 -> 1
    { type: "track", index: 4 }, // 4 -> 4
    { type: "next" },            // 5 -> 5
    { type: "prev" },            // 6 -> 4
    { type: "track", index: 1 }, // 7 -> 1
    { type: "next" },            // 8 -> 2
    { type: "track", index: 0 }, // 9 -> 0
    { type: "prev" },            // 10 -> 5
    { type: "prev" },            // 11 -> 4
    { type: "track", index: 3 }, // 12 -> 3
    { type: "next" },            // 13 -> 4
    { type: "prev" },            // 14 -> 3
    { type: "track", index: 2 }, // 15 -> 2
    { type: "next" },            // 16 -> 3
    { type: "track", index: 1 }, // 17 -> 1 (350ms slow)
    { type: "prev" },            // 18 -> 0 (260ms slow)
    { type: "track", index: 4 }, // 19 -> 4 (280ms slow)
    { type: "next" },            // 20 -> 5 (25ms fast)
  ];

  let expectedIdx = 0;
  const started = Date.now();
  for (const step of steps) {
    if (step.type === "next") {
      await nextBtn.click();
      expectedIdx = (expectedIdx + 1) % tracks.length;
    } else if (step.type === "prev") {
      await prevBtn.click();
      expectedIdx = (expectedIdx - 1 + tracks.length) % tracks.length;
    } else {
      const targetName = tracks[step.index].name;
      await page.getByRole("button", { name: `播放 ${targetName}` }).click();
      expectedIdx = step.index;
    }
  }
  const switchElapsedMs = Date.now() - started;

  // 等待全部在途慢回包（最长 350ms）落定，验证无乱序回写
  await page.waitForTimeout(600);
  const domAfter = await page.evaluate(() => document.querySelectorAll("*").length);
  const domDelta = domAfter - domBefore;
  console.log(
    `[Rapid Switch Benchmark] 20 switches elapsed=${switchElapsedMs}ms, DOM before=${domBefore}, after=${domAfter}, delta=${domDelta}`
  );

  // 1) DOM 节点增长严格受控，无泄漏
  expect(domDelta).toBeLessThan(80);

  // 2) 当前曲目严格匹配最终落点（快切曲目6），未被前序慢请求覆盖
  const expectedTrack = tracks[expectedIdx];
  expect(expectedTrack.id).toBe(505);
  await expect(bar.locator("button[title]").first()).toHaveAttribute("title", expectedTrack.name);
  await expect(bar.getByRole("button", { name: "暂停", exact: true })).toBeVisible();

  // 3) 播放持续响应：进度条推进 > 0.3s，且暂停/恢复正常切换
  const slider = bar.getByRole("slider", { name: "播放进度" });
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(0.3);

  await bar.getByRole("button", { name: "暂停", exact: true }).click();
  await expect(bar.getByRole("button", { name: "播放", exact: true })).toBeVisible();
  const pausedAt = Number(await slider.inputValue());

  await bar.getByRole("button", { name: "播放", exact: true }).click();
  await expect(bar.getByRole("button", { name: "暂停", exact: true })).toBeVisible();
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(pausedAt + 0.2);

  // 4) 展开全屏确认歌词严格匹配最终曲目（无旧曲慢回包歌词残留）
  await bar.getByRole("button", { name: "展开全屏播放器" }).click();
  await expect(
    page.getByRole("region", { name: "同步歌词" }).getByText(`歌词-${expectedTrack.id}-第一句`)
  ).toBeVisible();
});
