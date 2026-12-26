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
  await page.route((u) => u.pathname === "/api/music/comments", async (route) => {
    return route.fulfill({
      json: {
        hotComments: [
          {
            commentId: 9001,
            content: "冬天的第一场雪配上这首旋律，耳机里的氛围感直接拉满。",
            likedCount: 12840,
            timeStr: "2026-12-18",
            user: { nickname: "晚风听雪", avatarUrl: "" },
          },
          {
            commentId: 9002,
            content: "前奏一响瞬间回到那年平安夜的街头。",
            likedCount: 4320,
            timeStr: "2026-12-15",
            user: { nickname: "星海漫游者", avatarUrl: "" },
          },
        ],
        comments: [
          {
            commentId: 9003,
            content: "循环了一整晚，流畅又治愈！",
            likedCount: 28,
            timeStr: "刚刚",
            user: { nickname: "FlowSound听友", avatarUrl: "" },
          },
        ],
      },
    });
  });
  await page.route((u) => u.pathname === "/api/music", async (route) => {
    const { origin, searchParams } = new URL(route.request().url());
    const fn = searchParams.get("fn");
    const id = searchParams.get("id") || "";
    if (fn === "playlist/detail") {
      return route.fulfill({ json: { playlist: { name: "云端精选热歌", tracks: mockTracks } } });
    }
    if (fn === "song/url") {
      return route.fulfill({ json: { data: [{ url: `${origin}/fixture-${id}.wav` }] } });
    }
    if (fn === "lyric") {
      return route.fulfill({
        json: [
          { time: 0, endTime: 0.4, text: "作词：Fanko冯思源" },
          { time: 0.4, endTime: 0.7, text: "作曲：Fanko冯思源" },
          { time: 0.7, endTime: 1, text: "制作人：马也_Crabbit" },
          {
            time: 1,
            endTime: 3,
            text: "今年的第一场雪你没陪我看",
            syllables: [
              { time: 1.0, duration: 0.25, text: "今" },
              { time: 1.25, duration: 0.25, text: "年" },
              { time: 1.5, duration: 0.2, text: "的" },
              { time: 1.7, duration: 0.3, text: "第" },
              { time: 2.0, duration: 0.25, text: "一" },
              { time: 2.25, duration: 0.35, text: "场" },
              { time: 2.6, duration: 0.4, text: "雪你没陪我看" },
            ],
          },
          {
            time: 3,
            endTime: 6,
            text: "落单的恋人最害怕圣诞节",
            syllables: [
              { time: 3.0, duration: 0.35, text: "落" },
              { time: 3.35, duration: 0.35, text: "单" },
              { time: 3.7, duration: 0.2, text: "的" },
              { time: 3.9, duration: 0.4, text: "恋" },
              { time: 4.3, duration: 0.4, text: "人" },
              { time: 4.7, duration: 0.75, text: "最害怕圣诞节" },
            ],
          },
          { time: 6, endTime: 9, text: "还记得你陪我转在楼下的公园" },
          { time: 9, endTime: 12, text: "你让我走慢一些" },
          { time: 12, endTime: 15, text: "路灯把我们的影子拉得很长" },
          { time: 15, endTime: 18, text: "雪花落在肩头渐渐融化" },
        ],
      });
    }
    if (fn === "suggest") {
      return route.fulfill({
        json: {
          artists: [{ id: 2843, name: "孙燕姿" }],
          songs: [{ name: "遇见", artist: "孙燕姿" }],
        },
      });
    }
    if (fn === "search") {
      const offset = Number(searchParams.get("offset") || 0);
      const platform = searchParams.get("platform") || "netease";
      if (offset === 0) {
        return route.fulfill({
          json: {
            songs: mockTracks.map((t) => ({ ...t, platform })),
            total: mockTracks.length + 1,
            hasMore: true,
          },
        });
      }
      return route.fulfill({
        json: {
          songs: [
            {
              id: 204,
              name: "遇见",
              artists: [{ id: 2843, name: "孙燕姿" }],
              album: { id: 4, name: "The Moment", picUrl: "/icon-512.png" },
              duration: seconds * 1000,
              platform,
              platformId: `${platform}-204`,
            },
          ],
          total: mockTracks.length + 1,
          hasMore: false,
        },
      });
    }
    if (fn === "top/playlist") {
      const cat = searchParams.get("cat") || "全部";
      const darkCoverSvg =
        "data:image/svg+xml;utf8," +
        encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><rect width="320" height="320" fill="#0b0b0e"/><circle cx="160" cy="160" r="88" fill="#1e1e26"/></svg>');
      return route.fulfill({
        json: {
          playlists: [
            {
              id: "8801",
              name: `${cat} · 深夜街头微醺电台`,
              coverUrl: darkCoverSvg,
              playCount: 1284000,
              trackCount: 3,
              creator: "晚风策展人",
              description: "适合夜晚戴上耳机静静循环的城市氛围歌单。",
              tags: ["华语", "夜晚", "治愈"],
            },
            {
              id: "8802",
              name: `${cat} · 午后咖啡馆独立流行`,
              coverUrl: "/icon-512.png",
              playCount: 642000,
              trackCount: 3,
              creator: "FlowSound精选",
              description: "轻松慵懒的节奏，陪你度过专注下午。",
              tags: ["流行", "轻音乐"],
            },
          ],
          hasMore: false,
        },
      });
    }
    if (fn === "playlist/full") {
      return route.fulfill({
        json: {
          id: id || "8801",
          name: "全部 · 深夜街头微醺电台",
          coverUrl: "/icon-512.png",
          playCount: 1284000,
          trackCount: 3,
          creator: "晚风策展人",
          description: "适合夜晚戴上耳机静静循环的城市氛围歌单。",
          tags: ["华语", "夜晚", "治愈"],
          tracks: mockTracks,
        },
      });
    }
    if (fn === "artist/detail") {
      const name = searchParams.get("name") || "周杰伦";
      return route.fulfill({
        json: {
          id: 6452,
          name,
          alias: ["Jay Chou"],
          picUrl: "/icon-512.png",
          briefDesc: "华语流行乐代表音乐人、词曲创作者与制作人，融合 R&B、古典与国风美学。",
          musicSize: 50,
          albumSize: 15,
          hotSongs: mockTracks,
          albums: [
            {
              id: 18905,
              name: "叶惠美",
              picUrl: "/icon-512.png",
              publishTime: 1059580800000,
              size: 11,
              subType: "录音室版",
            },
            {
              id: 18903,
              name: "范特西",
              picUrl: "/icon-512.png",
              publishTime: 999993600000,
              size: 10,
              subType: "录音室版",
            },
          ],
        },
      });
    }
    if (fn === "album/detail") {
      const name = searchParams.get("name") || "叶惠美";
      return route.fulfill({
        json: {
          id: 18905,
          name,
          picUrl: "/icon-512.png",
          artistId: 6452,
          artistName: "周杰伦",
          publishTime: 1059580800000,
          company: "杰威尔音乐",
          subType: "录音室专辑",
          description: "2003 年经典录音室专辑，收录《晴天》《以父之名》《东风破》等代表作。",
          songs: mockTracks,
        },
      });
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

  // 验证发现页榜单强选中高亮与切换（热歌榜 -> 飙升榜 -> 抖音热歌榜 -> 热歌榜）
  const hotTab = page.locator('[role="tab"][data-chart="hot"]');
  const risingTab = page.locator('[role="tab"][data-chart="rising"]');
  const douyinTab = page.locator('[role="tab"][data-chart="douyin"]');
  await expect(hotTab).toHaveAttribute("aria-selected", "true");
  await expect(hotTab.getByText("当前")).toBeVisible();
  await expect(risingTab).toHaveAttribute("aria-selected", "false");
  await risingTab.click();
  await expect(risingTab).toHaveAttribute("aria-selected", "true");
  await expect(risingTab.getByText("当前")).toBeVisible();
  await expect(hotTab).toHaveAttribute("aria-selected", "false");
  await douyinTab.click();
  await expect(douyinTab).toHaveAttribute("aria-selected", "true");
  await expect(douyinTab.getByText("当前")).toBeVisible();
  await hotTab.click();
  await expect(hotTab).toHaveAttribute("aria-selected", "true");

  // 单击第一首播放并验证整张榜单入队（不是只入队 1 首）
  await page.getByRole("button", { name: "播放 落单恋人" }).click();
  const bar = page.getByRole("region", { name: "播放控制" });
  const slider = bar.getByRole("slider", { name: "播放进度" });
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(0.5);

  // 打开队列抽屉确认包含整张榜单 3 首，验证下移排序与另存为歌单
  await bar.getByTitle("播放队列").click();
  const queueDrawer = page.getByRole("region", { name: "播放队列" });
  await expect(queueDrawer).toBeVisible();
  await expect(queueDrawer.getByText("共 3 首")).toBeVisible();
  await queueDrawer.getByText("晴天").hover();
  await queueDrawer.getByRole("button", { name: "下移 晴天" }).click();
  const queueItemsText = await queueDrawer.locator('[draggable="true"]').allInnerTexts();
  expect(queueItemsText[2]).toContain("晴天");
  await queueDrawer.getByRole("button", { name: "另存为歌单" }).click();
  await queueDrawer.getByRole("textbox", { name: "新歌单名称" }).fill("临时队列歌单");
  await queueDrawer.getByRole("button", { name: "确认另存为歌单" }).click();
  await expect(page.getByText("已将 3 首歌曲另存为歌单「临时队列歌单」")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(queueDrawer).toHaveCount(0);

  // 验证睡眠定时倒计时徽章与关闭
  await bar.getByRole("button", { name: "倍速与定时" }).click();
  await bar.getByRole("button", { name: "15 分钟" }).click();
  await expect(bar.getByRole("button", { name: "倍速与定时" })).toContainText("15m");
  await bar.getByRole("button", { name: "倍速与定时" }).click();
  await expect(bar.getByText(/剩余 \d+:\d{2}/)).toBeVisible();
  await bar.getByRole("button", { name: "关闭定时" }).click();
  await expect(bar.getByRole("button", { name: "倍速与定时" })).not.toContainText("15m");

  // 验证焦点在按钮上按 Space 不会双触发（单次暂停 + 单次恢复）
  const pauseBtn = bar.getByRole("button", { name: "暂停", exact: true });
  await pauseBtn.focus();
  await page.keyboard.press("Space");
  await expect(bar.getByRole("button", { name: "播放", exact: true })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(bar.getByRole("button", { name: "暂停", exact: true })).toBeVisible();

  await page.screenshot({ path: info.outputPath("home-dark.png") });

  // 展开全屏沉浸页，验证 MineRadio 极光背景、真实 YRC 逐字音节(.fs-syl)、弹簧滚动与黑胶/禅意模式
  await bar.getByRole("button", { name: "展开全屏播放器" }).click();
  const lyrics = page.getByRole("region", { name: "同步歌词" });
  await expect(lyrics).toBeVisible();
  await expect(lyrics.locator('[aria-current="true"]')).toBeVisible();
  await page.waitForTimeout(350);
  await page.screenshot({ path: info.outputPath("full-player.png") });

  // 切换黑胶唱片唱针模式（V 键）
  await page.keyboard.press("v");
  await expect(page.getByRole("button", { name: "切换经典封面" })).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("full-player-vinyl.png") });
  await page.keyboard.press("v");

  // 验证极简左侧「更多操作」菜单与音量弹层均正常可用
  await page.getByRole("button", { name: "更多操作", exact: true }).click();
  await expect(page.getByRole("button", { name: "听友乐评" })).toBeVisible();
  await expect(page.getByRole("button", { name: "十段均衡器" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "调节音量", exact: true }).click();
  await expect(page.getByRole("slider", { name: "全屏音量" })).toBeVisible();
  await page.keyboard.press("Escape");

  // 验证正常态顶栏不包含冗余的「纯净歌词模式」与「校准歌词时间偏移」按钮
  await expect(page.getByRole("button", { name: "纯净歌词模式" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "校准歌词时间偏移" })).toHaveCount(0);

  // 验证纯净禅意歌词模式（Z 键）与收纳至「更多操作」中的歌词时间偏移校准弹层
  await page.keyboard.press("z");
  await expect(page.getByRole("button", { name: "退出纯净模式" })).toBeAttached();
  await page.screenshot({ path: info.outputPath("full-player-zen.png") });
  await page.keyboard.press("z");

  await page.getByRole("button", { name: "更多操作", exact: true }).click();
  const calibBtn = page.getByRole("button", { name: "校准歌词时间偏移" });
  await expect(calibBtn).toBeVisible();
  await calibBtn.click();
  const calibDlg = page.getByRole("dialog", { name: "歌词时间校准" });
  await expect(calibDlg).toBeVisible();
  await expect(calibDlg.getByText("逐字毫秒")).toBeVisible();
  await calibDlg.getByRole("button", { name: "+0.5s" }).click();
  await expect(calibDlg.getByText("+0.5s", { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("lyric-calibration.png") });
  await calibDlg.getByRole("button", { name: "重置歌词偏移" }).click();
  await expect(calibDlg.getByText("0.0s", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(calibDlg).toHaveCount(0);

  // 点击带 YRC 逐字时间戳的歌词行跳转，验证 .fs-syl 逐字连续渐变元素正常渲染
  await lyrics.getByRole("button", { name: /落单的恋人最害怕圣诞节/ }).click();
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThanOrEqual(3);
  await expect(lyrics.locator('[aria-current="true"] .fs-syl').first()).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("full-player-yrc.png") });
  await page.keyboard.press("Escape");
  await expect(lyrics).toHaveCount(0);

  // 验证悬浮歌词窗（词 按钮）无「拖动」字样，且磨砂玻璃评论抽屉正常
  await bar.getByRole("button", { name: "词", exact: true }).click();
  const webLyrics = page.getByRole("region", { name: "悬浮歌词" });
  await expect(webLyrics).toBeVisible();
  await expect(webLyrics.getByText(/拖动/)).toHaveCount(0);
  await page.waitForTimeout(220);
  await page.screenshot({ path: info.outputPath("floating-lyrics.png") });
  await bar.getByRole("button", { name: "词", exact: true }).click();

  await bar.getByRole("button", { name: "查看乐评" }).click();
  await expect(page.getByRole("dialog", { name: "歌曲评论" })).toBeVisible();
  await expect(page.getByText("晚风听雪")).toBeVisible();
  await page.screenshot({ path: info.outputPath("comments-drawer.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "歌曲评论" })).toHaveCount(0);

  // 验证点击下载按钮先弹出二次确认弹窗（支持选择音质、取消与确认下载）
  await bar.getByRole("button", { name: "下载歌曲" }).click();
  const dlDialog = page.getByRole("dialog", { name: "确认下载歌曲" });
  await expect(dlDialog).toBeVisible();
  await expect(dlDialog.getByText("确认离线下载")).toBeVisible();
  await page.screenshot({ path: info.outputPath("download-confirm-modal.png") });
  await dlDialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dlDialog).toHaveCount(0);

  // 再次打开确认弹窗 -> 选「无损」-> 点击「确认下载」正常发起下载并关闭弹窗
  await bar.getByRole("button", { name: "下载歌曲" }).click();
  await expect(dlDialog).toBeVisible();
  await dlDialog.getByRole("button", { name: /无损/ }).click();
  await dlDialog.getByRole("button", { name: "确认下载" }).click();
  await expect(dlDialog).toHaveCount(0);
  await expect(page.getByText(/已开始下载「落单恋人」/)).toBeVisible();

  // 验证点下一首正常切歌（因上方已将「晴天」下移至队尾，下一首应为「海屿你」，再下一首才是「晴天」）
  await bar.getByRole("button", { name: "下一首" }).click();
  await expect(bar.getByText("海屿你")).toBeVisible();
  await bar.getByRole("button", { name: "下一首" }).click();
  await expect(bar.getByText("晴天")).toBeVisible();

  // 每日推荐：确认展示真实歌单且支持换一批
  await page.getByRole("button", { name: "每日推荐" }).click();
  await expect(page.getByRole("heading", { name: "每日推荐" })).toBeVisible();
  await expect(page.getByText("落单恋人").first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("daily-dark.png") });

  // 漫游电台：确认多流派胶囊 + 实时曲池展示 + 切换流派
  await page.getByRole("button", { name: "漫游电台" }).click();
  await expect(page.getByRole("heading", { name: "漫游电台" })).toBeVisible();
  await expect(page.getByRole("button", { name: "摇滚", exact: true })).toBeVisible();
  await expect(page.getByText("落单恋人").first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("roaming-dark.png") });
  await page.getByRole("button", { name: "电子", exact: true }).click();
  await expect(page.getByRole("heading", { name: "电子 FM" })).toBeVisible();

  // 侧栏新建歌单 + 导入网易云外部歌单链接
  await page.getByTitle("新建歌单").click();
  await page.getByPlaceholder("新歌单名…").fill("深夜单曲循环");
  await page.getByRole("button", { name: "确认创建" }).click();
  await expect(page.getByRole("heading", { name: "深夜单曲循环" })).toBeVisible();

  await page.getByRole("button", { name: /^歌单/ }).click();
  await page.getByRole("button", { name: "导入网易云歌单" }).click();
  await page.getByPlaceholder(/粘贴网易云公开歌单链接/).fill("https://music.163.com/#/playlist?id=3778678");
  await page.getByRole("button", { name: "确认导入" }).click();
  await expect(page.getByRole("heading", { name: "云端精选热歌" })).toBeVisible();

  // 快捷键速查浮层（? 键）
  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "快捷键速查" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("shortcuts-modal.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "快捷键速查" })).toHaveCount(0);

  // 本地与下载页
  await page.getByRole("button", { name: /本地与下载/ }).click();
  await expect(page.getByRole("heading", { name: /本地与下载/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("local-music.png") });

  // 音源与设置页：保存自定义音源与切换浅色模式
  await page.getByRole("button", { name: "音源与设置" }).click();
  await expect(page.getByRole("heading", { name: "音源与设置" })).toBeVisible();
  await page.getByPlaceholder(/your-source\.example/).fill("https://source.test/match?name={name}");
  await page.getByRole("button", { name: "保存配置" }).click();
  await expect(page.getByText("音源与账号配置已保存到本机")).toBeVisible();
  await page.screenshot({ path: info.outputPath("settings-dark.png") });

  await page.getByRole("button", { name: "浅色", exact: true }).click();
  await page.getByRole("button", { name: "漫游电台" }).click();
  await page.waitForTimeout(220);
  await page.screenshot({ path: info.outputPath("roaming-light.png") });
  await page.getByRole("button", { name: "发现", exact: true }).click();
  await page.waitForTimeout(220);
  await page.screenshot({ path: info.outputPath("home-light-hot.png") });
  await page.locator('[role="tab"][data-chart="rising"]').click();
  await expect(page.locator('[role="tab"][data-chart="rising"]')).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(220);
  await page.screenshot({ path: info.outputPath("home-light-rising.png") });
  await page.getByRole("button", { name: "歌单广场" }).click();
  await expect(page.getByText(/深夜街头微醺电台/)).toBeVisible();
  await page.waitForTimeout(220);
  await page.screenshot({ path: info.outputPath("playlist-plaza-light.png") });

  // 验证搜索框建议键盘导航（ArrowDown + Enter）、一键播放与分页「加载更多」
  const searchInput = page.getByPlaceholder(/搜索歌曲/);
  await searchInput.click();
  await searchInput.fill("孙燕姿");
  const suggestList = page.getByRole("listbox", { name: "搜索建议" });
  await expect(suggestList).toBeVisible();
  await searchInput.press("ArrowDown");
  await expect(suggestList.getByRole("option", { name: "孙燕姿", exact: true })).toHaveAttribute("aria-selected", "true");
  await searchInput.press("Enter");
  await expect(page.getByRole("heading", { name: "「孙燕姿」" })).toBeVisible();
  await expect(page.getByText("落单恋人").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "播放全部" })).toBeVisible();
  const loadMoreBtn = page.getByRole("button", { name: "加载更多" });
  await expect(loadMoreBtn).toBeVisible();
  await loadMoreBtn.click();
  await expect(page.getByText("遇见").first()).toBeVisible();
  await expect(loadMoreBtn).toHaveCount(0);
  await page.waitForTimeout(200);
  await page.screenshot({ path: info.outputPath("search-sunyanzi.png") });

  // 验证窄视口下底部栏音量按钮与弹层可见可用
  await page.setViewportSize({ width: 820, height: 720 });
  const narrowVolBtn = bar.getByRole("button", { name: "调节音量" });
  await expect(narrowVolBtn).toBeVisible();
  await narrowVolBtn.click();
  await expect(bar.getByRole("slider", { name: "音量" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("narrow-player-bar.png") });
  await page.setViewportSize({ width: 1280, height: 800 });

  // 验证独立桌面歌词窗页面路由 (?window=lyrics) 配色选择器、字号选择器与锁定/解锁闭环（无毛玻璃底框开关、无拖动字样）
  await page.setViewportSize({ width: 800, height: 184 });
  await page.goto("/?window=lyrics");
  await expect(page.getByText("FlowSound · 流动之声")).toBeVisible();
  await expect(page.getByTitle(/毛玻璃/)).toHaveCount(0);
  await expect(page.getByText("拖动")).toHaveCount(0);

  // 悬停显示控制栏 -> 点击调色盘按钮选择预设与自定义颜色
  await page.mouse.move(400, 90);
  await page.getByRole("button", { name: "歌词配色" }).click();
  await expect(page.getByRole("region", { name: "选择歌词颜色" })).toBeVisible();
  await page.getByRole("button", { name: "暖阳金" }).click();
  await page.waitForTimeout(120);
  await page.screenshot({ path: info.outputPath("desktop-lyrics-color.png") });

  // 点击字号大小按钮调节字号
  await page.getByRole("button", { name: "字号大小" }).click();
  await expect(page.getByRole("region", { name: "调整歌词字号" })).toBeVisible();
  await page.getByRole("button", { name: "大", exact: true }).click();
  await expect(page.getByText("32px")).toBeVisible();
  await page.waitForTimeout(120);
  await page.screenshot({ path: info.outputPath("desktop-lyrics-size.png") });

  // 点击锁定位置 -> 悬停仍可清晰看到并点击「已锁定位置 · 点击解锁」解锁恢复控制栏
  await page.getByRole("button", { name: "锁定歌词位置" }).click();
  const unlockBtn = page.getByRole("button", { name: "解锁桌面歌词" });
  await expect(unlockBtn).toBeVisible();
  await page.waitForTimeout(120);
  await page.screenshot({ path: info.outputPath("desktop-lyrics-locked.png") });
  await unlockBtn.click();
  await expect(page.getByRole("button", { name: "锁定歌词位置" })).toBeVisible();
});

test("歌曲列表多选：批量收藏、就地新建歌单添加、批量下载二次确认与批量移除", async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setupRoutes(page);
  await page.goto("/");

  await expect(page.getByText("落单恋人").first()).toBeVisible();

  await page.getByRole("button", { name: "多选歌曲" }).click();
  const toolbar = page.getByRole("toolbar", { name: "批量操作" });
  await expect(toolbar).toBeVisible();
  await expect(toolbar).toContainText("已选 0 / 3");

  await page.getByRole("checkbox", { name: "选择 落单恋人" }).click();
  await page.getByRole("checkbox", { name: "选择 海屿你" }).click({ modifiers: ["Shift"] });
  await expect(toolbar).toContainText("已选 3 / 3");
  await page.getByRole("checkbox", { name: "选择 海屿你" }).click();
  await expect(toolbar).toContainText("已选 2 / 3");
  await page.screenshot({ path: info.outputPath("track-multi-select.png") });

  // 批量收藏
  await toolbar.getByRole("button", { name: "批量收藏" }).click();
  await expect(page.getByText("已收藏 2 首")).toBeVisible();

  // 批量下载二次确认弹窗：取消后保留当前多选状态
  await toolbar.getByRole("button", { name: "批量下载" }).click();
  const batchDlg = page.getByRole("dialog", { name: "确认批量下载" });
  await expect(batchDlg).toBeVisible();
  await expect(batchDlg).toContainText("共 2 首歌曲");
  await expect(batchDlg.getByRole("button", { name: "下载 2 首" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("batch-download-confirm.png") });
  await batchDlg.getByRole("button", { name: "取消", exact: true }).click();
  await expect(batchDlg).toHaveCount(0);
  await expect(toolbar).toContainText("已选 2 / 3");

  // 批量添加到歌单（就地新建歌单并添加，完成后自动退出多选）
  await toolbar.getByRole("button", { name: "批量添加到歌单" }).click();
  const picker = page.getByRole("dialog", { name: "添加到歌单" });
  await expect(picker).toBeVisible();
  await picker.getByRole("textbox", { name: "新歌单名称" }).fill("多选精选");
  await picker.getByRole("button", { name: "新建歌单并添加" }).click();
  await expect(page.getByText("已添加 2 首到「多选精选」")).toBeVisible();
  await expect(toolbar).toHaveCount(0);

  // 验证歌曲列表中点击歌手名称直达沉浸式歌手主页 -> 切换「代表专辑」-> 进入专辑详情页 -> 收藏为歌单
  await page.getByTitle("查看歌手：周杰伦").first().click();
  await expect(page.getByRole("heading", { name: "周杰伦", exact: true })).toBeVisible();
  await expect(page.getByText("Jay Chou")).toBeVisible();
  await page.screenshot({ path: info.outputPath("artist-view.png") });

  await page.getByRole("tab", { name: /代表专辑/ }).click();
  await expect(page.getByText("范特西")).toBeVisible();
  await page.getByText("叶惠美").first().click();
  await expect(page.getByRole("heading", { name: "叶惠美", exact: true })).toBeVisible();
  await expect(page.getByText("杰威尔音乐")).toBeVisible();
  await page.screenshot({ path: info.outputPath("album-view.png") });

  // 验证发现页「歌单广场」分类浏览与进入云端歌单详情页
  await page.getByRole("button", { name: "发现", exact: true }).click();
  await page.getByRole("button", { name: "歌单广场" }).click();
  await expect(page.getByText(/深夜街头微醺电台/)).toBeVisible();
  await page.waitForTimeout(140);
  await page.screenshot({ path: info.outputPath("playlist-plaza.png") });
  await page.getByText(/深夜街头微醺电台/).first().click();
  await expect(page.getByRole("heading", { name: /深夜街头微醺电台/ })).toBeVisible();
  await expect(page.getByText("晚风策展人")).toBeVisible();
  await page.screenshot({ path: info.outputPath("cloud-playlist.png") });

  // 进入刚建的歌单，验证全选 + 批量从歌单移除
  await page.getByTitle("多选精选").click();
  await expect(page.getByRole("heading", { name: "多选精选" })).toBeVisible();
  await page.getByRole("button", { name: "多选歌曲" }).click();
  const plToolbar = page.getByRole("toolbar", { name: "批量操作" });
  await plToolbar.getByRole("button", { name: /全选/ }).click();
  await expect(plToolbar).toContainText("已选 2 / 2");
  await plToolbar.getByRole("button", { name: "批量从歌单移除" }).click();
  await expect(page.getByText("已从歌单移除 2 首")).toBeVisible();
  await expect(page.getByText(/歌单还是空的/)).toBeVisible();
});
