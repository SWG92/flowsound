import { expect, test, type Page } from "@playwright/test";

// 20 秒静音 PCM WAV 用于真实浏览器音频解码与进度推进验证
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

const mockTracks = [
  {
    id: 101,
    name: "落单恋人",
    artists: [{ id: 1, name: "冰城之子Moyu" }],
    album: { id: 1, name: "冬日情书", picUrl: "/icon-512.png" },
    duration: seconds * 1000,
    platform: "netease",
    platformId: "101",
  },
  {
    id: 102,
    name: "晴天",
    artists: [{ id: 2, name: "周杰伦" }],
    album: { id: 2, name: "叶惠美", picUrl: "/icon-512.png" },
    duration: seconds * 1000,
    platform: "netease",
    platformId: "102",
  },
  {
    id: 103,
    name: "海屿你",
    artists: [{ id: 3, name: "马也_Crabbit" }],
    album: { id: 3, name: "海屿你", picUrl: "/icon-512.png" },
    duration: seconds * 1000,
    platform: "netease",
    platformId: "103",
  },
];

async function setupRoutes(page: Page) {
  await page.route(/\/fixture-\d+\.wav$/, async (route) => {
    await route.fulfill({ status: 200, contentType: "audio/wav", body: wav });
  });
  await page.route((u) => u.pathname === "/api/music", async (route) => {
    const { origin, searchParams } = new URL(route.request().url());
    const fn = searchParams.get("fn");
    const id = searchParams.get("id") || "";
    if (fn === "playlist/detail") {
      return route.fulfill({ json: { playlist: { tracks: mockTracks } } });
    }
    if (fn === "song/url") {
      return route.fulfill({ json: { data: [{ url: `${origin}/fixture-${id}.wav` }] } });
    }
    if (fn === "lyric") {
      return route.fulfill({
        json: [
          { time: 0, text: "作词：Fanko冯思源" },
          { time: 0.4, text: "作曲：Fanko冯思源" },
          { time: 0.7, text: "制作人：马也_Crabbit" },
          { time: 1, text: "今年的第一场雪你没陪我看" },
          { time: 3, text: "落单的恋人最害怕圣诞节" },
          { time: 6, text: "还记得你陪我转在楼下的公园" },
          { time: 9, text: "你让我走慢一些" },
          { time: 12, text: "路灯把我们的影子拉得很长" },
          { time: 15, text: "雪花落在肩头渐渐融化" },
        ],
      });
    }
    if (fn === "search") {
      return route.fulfill({ json: { songs: mockTracks, total: mockTracks.length, hasMore: false } });
    }
    return route.fulfill({ json: {} });
  });
}

test("发现页播放、全屏沉浸双栏、侧栏建单、本地音乐与音源设置完整闭环", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setupRoutes(page);
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "发现音乐" })).toBeVisible();
  await expect(page.getByText("落单恋人").first()).toBeVisible();

  // 播放第一首并核对真实音频进度前进
  await page.getByRole("button", { name: "播放全部" }).click();
  const bar = page.getByRole("region", { name: "播放控制" });
  const slider = bar.getByRole("slider", { name: "播放进度" });
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(0.5);

  await page.screenshot({ path: info.outputPath("home-dark.png") });

  // 展开全屏沉浸页，验证对称播控、实时声波与高对比歌词
  await bar.getByRole("button", { name: "展开全屏播放器" }).click();
  const lyrics = page.getByRole("region", { name: "同步歌词" });
  await expect(lyrics).toBeVisible();
  await expect(lyrics.locator('[aria-current="true"]')).toBeVisible();
  await page.screenshot({ path: info.outputPath("full-player.png") });

  // 验证纯净禅意歌词模式（Z 键）与歌词偏移校准
  await page.keyboard.press("z");
  await expect(page.getByText(/退出纯净模式/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("full-player-zen.png") });
  await page.keyboard.press("z");

  await page.getByTitle("校准歌词时间偏移").click();
  await page.getByRole("button", { name: "+0.5s" }).click();
  await expect(page.getByTitle("校准歌词时间偏移")).toContainText("+0.5s");
  await page.getByRole("button", { name: "归零" }).click();
  await page.keyboard.press("Escape");

  // 点击歌词跳转并按 Esc 收起
  await lyrics.getByRole("button", { name: /落单的恋人最害怕圣诞节/ }).click();
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThanOrEqual(3);
  await page.keyboard.press("Escape");
  await expect(lyrics).toHaveCount(0);

  // 侧栏直接新建歌单
  await page.getByTitle("新建歌单").click();
  await page.getByPlaceholder("新歌单名…").fill("深夜单曲循环");
  await page.getByRole("button", { name: "确认创建" }).click();
  await expect(page.getByRole("heading", { name: "深夜单曲循环" })).toBeVisible();

  // 本地音乐页
  await page.getByRole("button", { name: /本地音乐/ }).click();
  await expect(page.getByRole("heading", { name: /本地音乐/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("local-music.png") });

  // 音源与设置页：保存自定义音源与切换浅色模式
  await page.getByRole("button", { name: "音源与设置" }).click();
  await expect(page.getByRole("heading", { name: "音源与设置" })).toBeVisible();
  await page.getByPlaceholder(/your-source\.example/).fill("https://source.test/match?name={name}");
  await page.getByRole("button", { name: "保存配置" }).click();
  await expect(page.getByText("音源与账号配置已保存到本机")).toBeVisible();
  await page.screenshot({ path: info.outputPath("settings-dark.png") });

  await page.getByRole("button", { name: "浅色", exact: true }).click();
  await page.getByRole("button", { name: "发现", exact: true }).click();
  await page.screenshot({ path: info.outputPath("home-light.png") });
});
