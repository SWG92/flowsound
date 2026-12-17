import { expect, test } from "@playwright/test";

const track = (id: number, name: string, platform = "netease") => ({
  id, name, platform, platformId: String(id), duration: 125000,
  artists: [{ id: 0, name: "独立歌手" }], album: { id: 0, name: "专辑", picUrl: "" },
});

test.use({ serviceWorkers: "block" });

test("榜单独立失败和重试，触屏宽度能收藏、查看菜单和进入音乐库", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const counts = new Map<string, number>();
  await page.route("**/api/music?*", async (route) => {
    const id = new URL(route.request().url()).searchParams.get("id")!;
    counts.set(id, (counts.get(id) ?? 0) + 1);
    if (id === "19723756" && counts.get(id) === 1) return route.fulfill({ status: 502, json: {} });
    await route.fulfill({ json: { playlist: { tracks: [track(Number(id), "榜单歌曲" + id)] } } });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "播放 榜单歌曲3778678" })).toBeVisible();
  await page.getByRole("tab", { name: "飙升榜" }).click();
  await expect(page.getByText(/飙升榜加载失败，请检查网络后重试/)).toBeVisible();
  await page.getByRole("button", { name: "重新加载" }).click();
  const name = "榜单歌曲19723756";
  await page.getByRole("button", { name: "收藏 " + name }).click();
  await page.getByRole("button", { name: "更多操作 " + name }).click();
  await expect(page.getByRole("button", { name: "取消收藏" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "打开菜单" }).click();
  await page.getByRole("link", { name: "我喜欢的" }).click();
  await expect(page.getByRole("button", { name: "播放 " + name })).toBeVisible();
  expect(counts.get("3778678")).toBe(1);
  expect(counts.get("19723756")).toBe(2);
  expect(await page.locator("main").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("多源搜索补齐失败来源、跨页去重，导航恢复关键词，区分无结果与断网", async ({ page }) => {
  const calls: string[] = [];
  await page.route("**/api/music?*", async (route) => {
    const q = new URL(route.request().url()).searchParams;
    if (q.get("fn") === "suggest") {
      return route.fulfill({ json: { artists: [{ id: 1, name: "第二次" }], songs: [] } });
    }
    const source = q.get("platform")!;
    const keyword = q.get("keywords");
    const first = !calls.includes(source);
    calls.push(source);
    if (keyword === "断网" || (first && source === "qq")) return route.fulfill({ status: 502, json: {} });
    const id = ["kugou", "netease", "qq"].indexOf(source) + 1;
    const more = q.get("offset") === "0";
    const songs = keyword === "第二次" ? [] : [track(id, source, source), ...(!more ? [track(4, "新歌")] : [])];
    await route.fulfill({ json: { songs, total: 15, hasMore: !!songs.length && more } });
  });
  await page.goto("/search?q=first");
  await expect(page.getByText("QQ音乐暂时不可用")).toBeVisible();
  await expect(page.getByText(/已加载 2 首/)).toBeVisible();
  expect(calls.sort()).toEqual(["kugou", "netease", "qq"]);
  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByText(/已加载 3 首/)).toBeVisible();
  expect(calls).toHaveLength(4);
  await page.getByRole("button", { name: "加载更多" }).click();
  await expect(page.getByText(/已加载 4 首/)).toBeVisible();
  const input = page.getByRole("combobox");
  await input.fill("二");
  await expect(page.getByRole("option")).toHaveCount(1);
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page.getByText("未找到相关歌曲")).toBeVisible();
  await page.getByRole("button", { name: "后退" }).click();
  await expect(input).toHaveValue("first");
  await input.fill("断网");
  await input.press("Enter");
  await expect(page.getByText(/搜索失败/)).toBeVisible();
  await expect(page.getByText("未找到相关歌曲")).toHaveCount(0);
});

test("性能模式立即停启画布，主题在短窗口可用且刷新后保留", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await page.goto("/settings");
  const theme = page.getByRole("button", { name: "深色模式", exact: true });
  await expect(theme).toBeInViewport({ ratio: 1 });
  await theme.click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.locator("canvas")).toHaveCount(1);
  await page.getByRole("button", { name: "已关闭", exact: true }).click();
  await expect(page.locator("canvas")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/performance/);
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("button", { name: "已开启", exact: true }).click();
  await expect(page.locator("canvas")).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("canvas")).toHaveCount(0);
});

test("慢平台不阻塞搜索结果，跨窗口同步收藏和黑名单及可见数量", async ({ context, page }) => {
  const slow = Promise.withResolvers<void>();
  await context.route("**/api/music?*", async (route) => {
    const platform = new URL(route.request().url()).searchParams.get("platform");
    if (platform === "qq") await slow.promise;
    const songs = platform === "kugou" ? [] : [platform === "qq" ? track(2, "慢歌", "qq") : track(1, "快歌")];
    await route.fulfill({ json: { songs, total: songs.length, hasMore: false } });
  });
  await page.goto("/search?q=test");
  try {
    await expect(page.getByRole("button", { name: "播放 快歌" })).toBeVisible();
  } finally {
    slow.resolve();
  }
  await expect(page.getByText(/已加载 2 首/)).toBeVisible();
  const other = await context.newPage();
  await other.goto("/search?q=test");
  await other.getByRole("button", { name: "收藏 快歌" }).click();
  await expect(page.getByRole("button", { name: "取消收藏 快歌" })).toBeVisible();
  await page.getByRole("button", { name: "更多操作 慢歌" }).click();
  await page.getByRole("button", { name: "加入黑名单" }).click();
  await expect(page.getByText(/已加载 1 首/)).toBeVisible();
  await expect(other.getByText(/已加载 1 首/)).toBeVisible();
  await expect(other.getByRole("button", { name: "播放 慢歌" })).toHaveCount(0);
});

test("QQ 联想降级明确提示，重试后可继续翻页，已结束来源不再请求", async ({ page }) => {
  const calls: string[] = [];
  await page.route("**/api/music?*", async (route) => {
    const q = new URL(route.request().url()).searchParams;
    const source = q.get("platform")!;
    const qq = source === "qq";
    const limited = qq && !calls.includes(source);
    calls.push(source);
    const more = qq && !limited && q.get("offset") === "0";
    const songs = !qq ? [] : limited ? [track(1, "联想曲", "qq")] :
      [more ? track(2, "主搜索曲", "qq") : track(3, "第二页", "qq")];
    return route.fulfill({ json: { limited, songs, total: songs.length, hasMore: more } });
  });
  await page.goto("/search?q=qq");
  await expect(page.getByText(/暂时只显示联想结果/)).toBeVisible();
  await page.getByRole("button", { name: "重试" }).click();
  await expect(page.getByRole("button", { name: "播放 主搜索曲" })).toBeVisible();
  await page.getByRole("button", { name: "加载更多" }).click();
  await expect(page.getByRole("button", { name: "播放 第二页" })).toBeVisible();
  expect(calls.filter((s) => s !== "qq").sort()).toEqual(["kugou", "netease"]);
  expect(calls.filter((s) => s === "qq")).toHaveLength(3);
});
