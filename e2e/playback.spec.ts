import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 850 } });

// 30 秒单声道静音 PCM。让浏览器真实解码和定位，不替换 Howler、Audio 或计时器。
const seconds = 30;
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

const tracks = [101, 102].map((id) => ({
  id, name: `声轨 ${id}`, artists: [{ id: 1, name: "测试歌手" }],
  album: { id: 1, name: "播放回归", picUrl: "" }, duration: seconds * 1000,
}));

async function openPlayer(page: Page, delay?: (fn: string, id: string) => Promise<void> | undefined, longLyrics = false, instrumental = false) {
  await page.route(/\/fixture-\d+-\d+\.wav$/, async (route) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range || "");
    const start = Number(range?.[1] || 0);
    const end = Math.min(Number(range?.[2] || wav.length - 1), wav.length - 1);
    await route.fulfill({
      status: range ? 206 : 200,
      contentType: "audio/wav",
      headers: {
        "Accept-Ranges": "bytes",
        ...(range && { "Content-Range": `bytes ${start}-${end}/${wav.length}` }),
      },
      body: wav.subarray(start, end + 1),
    });
  });
  await page.route((url) => url.pathname === "/api/music", async (route) => {
    const { origin, searchParams } = new URL(route.request().url());
    const fn = searchParams.get("fn") || "";
    const id = searchParams.get("id") || "";
    await delay?.(fn, id);
    if (fn === "playlist/detail") return route.fulfill({ json: { playlist: { tracks: instrumental ? tracks.map(t => ({ ...t, name: "很长的歌名用于测试播放栏是否存在无意的位移 " + t.id })) : tracks } } });
    if (fn === "song/url") {
      const url = `${origin}/fixture-${id}-${searchParams.get("br")}.wav`;
      return route.fulfill({ json: { data: [{ url }] } });
    }
    if (fn === "search" && searchParams.get("platform") === "kugou") {
      return route.fulfill({ json: { songs: [{ ...tracks[0], id: 201, platform: "kugou", platformId: "201" }] } });
    }
    if (fn === "lyric" && instrumental) return route.fulfill({ json: [] });
    if (fn === "lyric" && longLyrics) return route.fulfill({ json: Array.from({ length: 27 }, (_, i) => ({
      time: i, text: ["晚风吹过安静的街道", "天边的云慢慢散开", "远处灯火映着星海", "我们沿着河岸走向明天"][i % 4] + " " + i,
    })) });
    if (fn === "lyric") return route.fulfill({ json: [{ time: 0, text: `歌词 ${id}` }] });
    await route.fulfill({ json: { songs: [] } });
  });
  await page.goto("/");
  const player = page.getByRole("region", { name: "播放控制" });
  await expect(player).toBeVisible();
  const slider = player.getByRole("slider", { name: "播放进度" });
  const position = async () => Number(await slider.inputValue());
  const button = (name: string) => player.getByRole("button", { name, exact: true });
  const playAll = page.getByRole("button", { name: "播放全部", exact: true });
  await playAll.click();
  return { player, slider, position, button };
}

test("音频进度前进，暂停定位后刷新保持暂停，再取址从保存处续播", async ({ page }) => {
  const { player, slider, position, button } = await openPlayer(page);
  await expect.poll(position).toBeGreaterThan(0.5);
  await button("暂停").click();
  await expect(button("播放")).toBeVisible();
  await player.locator('[data-slot="slider"]').filter({ has: page.getByRole("slider", { name: "播放进度" }) })
    .locator('[data-slot="slider-track"]').click();
  await expect.poll(position).toBeCloseTo(seconds / 2, 0);
  const target = await position();

  await page.reload();
  await expect(player.getByText("声轨 101")).toBeVisible();
  await expect(button("播放")).toBeVisible();
  await expect.poll(position).toBeCloseTo(target, 1);
  await slider.press("ArrowRight");
  await expect.poll(position).toBeCloseTo(target + 0.1, 1);
  const fresh = page.waitForRequest((request) => {
    const query = new URL(request.url()).searchParams;
    return query.get("fn") === "song/url" && query.get("fresh") === "1" && query.get("id") === "101";
  });
  await button("播放").click();
  await fresh;
  await expect.poll(position).toBeGreaterThan(target + 0.6);
  await button("暂停").click();
  await button("320K").click();
  await player.getByRole("button", { name: /标准/ }).click();
  await expect(button("128K")).toBeVisible();
  await expect(button("播放")).toBeVisible();
  await expect.poll(position).toBeGreaterThan(target);
});

test("小屏下慢歌词不阻塞播放，切歌后旧歌词不覆盖当前歌曲", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const slow = Promise.withResolvers<void>();
  const { player, position, button } = await openPlayer(page, (fn, id) =>
    fn === "lyric" && id === "101" ? slow.promise : undefined);
  try {
    await expect.poll(position).toBeGreaterThan(0.5);
    await button("下一首").click();
    await expect(player.getByText("声轨 102")).toBeVisible();
  } finally {
    slow.resolve();
  }
  await expect.poll(position).toBeGreaterThan(0.5);
  await button("展开播放器").click();
  await expect(page.getByText("歌词 102", { exact: true })).toBeVisible();
  await expect(page.getByText("歌词 101", { exact: true })).toHaveCount(0);
});

test("取消正在取址的点播后，延迟回包不会自行起播", async ({ page }) => {
  const slow = Promise.withResolvers<void>();
  const { player, button } = await openPlayer(page, (fn) => fn === "song/url" ? slow.promise : undefined);
  const completed = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/api/music") &&
    new URL(response.url()).searchParams.get("fn") === "song/url");
  try {
    await button("取消加载").click();
  } finally {
    slow.resolve();
  }
  await (await completed).finished();
  await expect(player.getByText("还没有播放歌曲")).toBeVisible();
  await expect(button("暂停")).toHaveCount(0);
});

test("暂停时手动换源，失败保留进度，切换成功可续播并同步歌词", async ({ page }) => {
  const { button, player, position } = await openPlayer(page);
  await expect.poll(position).toBeGreaterThan(0.5);
  await button("暂停").click();
  const start = await position();
  const dialog = page.getByRole("dialog", { name: "切换音源" });
  await button("切换音源，网易云").click();
  await dialog.getByRole("button", { name: "QQ音乐" }).click();
  await expect(page.getByText(/已保留原音源/)).toBeVisible();
  await button("切换音源，网易云").click();
  await dialog.getByRole("button", { name: "酷狗" }).click();
  await expect(button("切换音源，酷狗")).toBeVisible();
  await expect(button("播放")).toBeVisible();
  await expect.poll(position).toBeCloseTo(start, 0);
  await expect(player.getByText("声轨 101")).toBeVisible();
  await button("播放").click();
  await expect.poll(position).toBeGreaterThan(start + 0.6);
  await button("展开播放器").click();
  await expect(page.getByText("歌词 201", { exact: true })).toBeVisible();
});

test("手机队列筛选、定位、移除及二次确认清空", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const { player } = await openPlayer(page);
  await player.getByTitle("播放队列").click();
  const queue = page.getByRole("region", { name: "播放队列" });
  const search = queue.getByRole("searchbox");
  await search.fill("102");
  await expect(queue.getByText("匹配 1 首")).toBeVisible();
  await queue.getByRole("button", { name: "下一首播放 声轨 102" }).click();
  await queue.getByRole("button", { name: "定位当前歌曲" }).click();
  await expect(search).toHaveValue("");
  await expect(queue.locator("[aria-current=true]")).toContainText("声轨 101");
  await queue.getByTitle(/清空队列/).click();
  await queue.getByRole("button", { name: "取消" }).click();
  await search.fill("102");
  await queue.getByRole("button", { name: "从队列移除 声轨 102" }).click();
  await expect(queue.getByText("队列中没有匹配的歌曲")).toBeVisible();
  await queue.getByTitle(/清空队列/).click();
  await queue.getByRole("button", { name: "确认清空" }).click();
  await expect(queue.getByText(/当前第 1 首 · 共 1 首/)).toBeVisible();
});

test("目标音频链接失效时换源不会打断原曲", async ({ page }) => {
  const { button, position } = await openPlayer(page);
  await expect.poll(position).toBeGreaterThan(0.5);
  await page.route("**/fixture-201-*.wav", (route) => route.fulfill({ status: 403 }));
  await button("切换音源，网易云").click();
  await page.getByRole("dialog", { name: "切换音源" }).getByRole("button", { name: "酷狗" }).click();
  await expect(page.getByText(/已保留原音源/)).toBeVisible();
  await expect(button("切换音源，网易云")).toBeVisible();
  const time = await position();
  await expect.poll(position).toBeGreaterThan(time + 0.5);
});

test("播放所选只播放勾选的歌曲，音频解码后队列仅有一首", async ({ page }) => {
  await page.addInitScript((songs) => localStorage.setItem("flowsound_favorite_songs", JSON.stringify(songs)), tracks);
  const { player, position } = await openPlayer(page);
  await expect(player.getByText("声轨 101")).toBeVisible();
  await page.getByRole("link", { name: "我喜欢的" }).click();
  await page.getByRole("button", { name: "批量选择" }).click();
  await page.getByRole("checkbox", { name: "选择 声轨 102" }).check();
  await page.getByRole("button", { name: "播放所选" }).click();
  await expect(player.getByText("声轨 102")).toBeVisible();
  await expect.poll(position).toBeGreaterThan(0.5);
  await player.getByTitle("播放队列").click();
  const queue = page.getByRole("region", { name: "播放队列" });
  await expect(queue.getByRole("button", { name: /^播放队列歌曲/ })).toHaveCount(1);
  await expect(queue.getByRole("button", { name: "播放队列歌曲 声轨 102" })).toBeVisible();
});

test("手机播放设置支持倍速、音质、定时、音量和均衡器，关闭后可展开歌词", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const { player, button, position } = await openPlayer(page);
  await expect.poll(position).toBeGreaterThan(0.2);
  await button("播放设置").click();
  const panel = page.getByRole("dialog", { name: "播放设置" });
  await expect(panel.getByRole("button", { name: "320K" })).toBeVisible();
  await panel.getByRole("button", { name: "1.25x" }).click();
  await expect(panel.getByRole("button", { name: "1.25x" })).toHaveAttribute("aria-pressed", "true");
  await panel.getByRole("button", { name: "静音" }).click();
  await expect(panel.getByText("0%", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "取消静音" }).click();
  await panel.getByRole("button", { name: "30分钟" }).click();
  await expect(panel.getByText("剩余 30m")).toBeVisible();
  await page.screenshot({ path: info.outputPath("settings-mobile.png"), animations: "disabled" });
  await panel.getByRole("button", { name: "均衡器" }).click();
  const eq = page.getByRole("dialog", { name: "均衡器" });
  await expect(eq).toBeVisible();
  await expect(eq.getByRole("slider")).toHaveCount(10);
  await page.screenshot({ path: info.outputPath("eq-mobile.png"), animations: "disabled" });
  expect(await eq.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(eq).toHaveCount(0);
  await player.getByRole("button", { name: "展开播放器" }).click();
  await expect(page.getByTitle("收起", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "全屏播放队列" }).click();
  const queue = page.getByRole("region", { name: "播放队列" });
  await expect(queue).toBeVisible();
  await queue.getByLabel("搜索队列").fill("测试歌手 102");
  await expect(queue.getByRole("button", { name: /^播放队列歌曲/ })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(queue.getByLabel("搜索队列")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(queue).toHaveCount(0);
  await expect(page.getByTitle("收起", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTitle("收起", { exact: true })).toHaveCount(0);
});

test("定时渐弱不覆盖手动音量，到时暂停，快捷键和按钮共享恢复音量", async ({ page }) => {
  await page.clock.install();
  const { player, position, button } = await openPlayer(page);
  await expect.poll(position).toBeGreaterThan(0.2);
  await player.getByTitle("定时关闭", { exact: true }).click();
  await button("15分钟").click();
  await page.clock.fastForward(885000);
  await expect(player.getByTitle(/定时关闭：还剩/)).toBeVisible();
  await player.getByRole("slider", { name: "音量" }).press("ArrowLeft");
  await page.clock.fastForward(16000);
  await expect(button("播放")).toBeVisible();
  await expect.poll(() => page.evaluate(() => Number(localStorage.getItem("flowsound_volume")))).toBeCloseTo(0.79);
  await page.locator("body").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("m");
  await player.getByTitle("取消静音").click();
  await expect.poll(async () => Number(await player.getByRole("slider", { name: "音量" }).inputValue())).toBeCloseTo(0.79);
});

test("背景画布暂停后停止持续绘制，恢复播放后重新绘制", async ({ page }) => {
  await page.addInitScript(() => {
    const proto = WebGLRenderingContext.prototype;
    const draw = proto.drawArrays;
    proto.drawArrays = function (...args) {
      if (this.canvas instanceof HTMLCanvasElement) {
        const data = this.canvas.dataset;
        data.draws = String(Number(data.draws || 0) + 1);
      }
      return draw.apply(this, args);
    };
  });
  const { button } = await openPlayer(page);
  const canvas = page.locator("canvas").first();
  await expect(canvas).toHaveAttribute("data-flow", /on|failed/, { timeout: 9000 });
  test.skip(await canvas.getAttribute("data-flow") === "failed", "当前设备不支持 WebGL");
  const frames = async () => Number(await canvas.getAttribute("data-draws"));
  await expect.poll(frames).toBeGreaterThan(2);
  await button("暂停").click();
  await page.waitForTimeout(300);
  const paused = await frames();
  await page.waitForTimeout(1000);
  expect(await frames()).toBe(paused);
  console.log("暂停一秒内新增绘制", (await frames()) - paused);
  await button("播放").click();
  await expect.poll(frames).toBeGreaterThan(paused + 1);
});

test("全屏歌词手动浏览、暂停跳转、回到当前行与小屏布局", async ({ page }, info) => {
  const { button, position } = await openPlayer(page, undefined, true);
  await expect.poll(position).toBeGreaterThan(0.2);
  await button("暂停").click();
  await button("展开播放器").click();
  const lyrics = page.getByRole("region", { name: "同步歌词" });
  await expect(lyrics).toBeVisible();
  await expect(page.locator(".stage-cover")).toBeVisible();
  await expect(page.getByRole("button", { name: "封面", exact: true })).toHaveCount(0);
  await lyrics.hover();
  await page.mouse.wheel(0, 300);
  await expect(page.getByText("回到当前行")).toBeVisible();
  await page.getByText("回到当前行").click();
  await lyrics.getByRole("button").nth(12).click();
  await expect.poll(position).toBe(12);
  await expect(lyrics.locator('[aria-current="true"]')).toContainText("12");
  await page.screenshot({ path: info.outputPath("lyrics-wide.png"), animations: "disabled" });
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(page.locator(".stage-cover")).toBeHidden();
  await expect(lyrics.locator('[aria-current="true"]')).toBeInViewport();
  await page.screenshot({ path: info.outputPath("lyrics-phone.png"), animations: "disabled" });
  await page.getByRole("button", { name: "封面", exact: true }).click();
  await expect(page.locator(".stage-cover")).toBeVisible();
});

test("切歌复用正在取址的下一首，只请求一次", async ({ page }) => {
  const slow = Promise.withResolvers<void>();
  let calls = 0;
  const { player, button } = await openPlayer(page, (fn, id) => {
    if (fn === "song/url" && id === "102") { calls++; return slow.promise; }
  });
  await expect.poll(() => calls).toBe(1);
  await button("下一首").click();
  await expect(button("取消加载")).toBeVisible();
  slow.resolve();
  await expect(player.getByText("声轨 102")).toBeVisible();
  expect(calls).toBe(1);
});

test("顺序播放提前缓冲第二轨，曲尾交接复用同一个音频元素", async ({ page }) => {
  let buffered = 0;
  let playing = 0;
  await page.addInitScript(() => {
    const original = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function () {
      if (this.src.includes("fixture-102-")) {
        const tag = String(Math.random());
        this.addEventListener("canplaythrough", () => console.debug("ready:" + tag), { once: true });
        this.addEventListener("playing", () => console.debug("start:" + tag), { once: true });
      }
      original.call(this);
    };
  });
  page.on("console", msg => {
    if (msg.text().startsWith("ready:")) buffered ||= Number(msg.text().slice(6));
    if (msg.text().startsWith("start:")) playing = Number(msg.text().slice(6));
  });
  const { player, position } = await openPlayer(page);
  await expect.poll(position).toBeGreaterThan(.2);
  const bar = player.locator('[data-slot="slider"]').filter({ has: page.getByRole("slider", { name: "播放进度" }) })
    .locator('[data-slot="slider-track"]');
  const box = (await bar.boundingBox())!;
  await bar.click({ position: { x: box.width * .88, y: box.height / 2 } });
  await expect.poll(() => buffered).toBeGreaterThan(0);
  expect(playing).toBe(0);
  await expect(player.getByText("声轨 102")).toBeVisible({ timeout: 7000 });
  await expect.poll(() => playing).toBe(buffered);
  await expect.poll(position).toBeGreaterThan(.2);
});

test("逐字高亮随播放前进并在暂停时冻结", async ({ page }) => {
  const { button } = await openPlayer(page);
  await button("展开播放器").click();
  const lit = page.locator(".karaoke i.lit");
  await expect.poll(() => lit.count()).toBeGreaterThan(1);
  await page.getByTitle("收起", { exact: true }).click();
  await button("暂停").click();
  await button("展开播放器").click();
  await expect(lit.first()).toBeVisible();
  const count = await lit.count();
  await page.waitForTimeout(500);
  expect(await lit.count()).toBe(count);
});

test("无歌词时仅居中显示封面，长歌名悬停后保持原位", async ({ page }) => {
  const { player, button, position } = await openPlayer(page, undefined, false, true);
  await expect.poll(position).toBeGreaterThan(.2);
  const title = player.locator('p[title^="很长的歌名"]');
  const bounds = await title.boundingBox();
  await title.hover();
  await expect(title).toHaveCSS("animation-name", "none");
  await expect(title).toHaveCSS("text-overflow", "ellipsis");
  expect(await title.boundingBox()).toEqual(bounds);
  await button("展开播放器").click();
  await expect(page.locator(".stage-cover")).toBeVisible();
  await expect(page.locator(".stage-lines, .stage-tabs")).toHaveCount(0);
  const cover = (await page.locator(".stage-cover").boundingBox())!;
  expect(Math.abs(cover.x + cover.width / 2 - page.viewportSize()!.width / 2)).toBeLessThan(2);
});
