# FlowSound · 让音乐流动起来

FlowSound 把网易云音乐、QQ 音乐和酷狗音乐的公开搜索放在同一个播放器里。支持浏览器、可安装的 PWA 和 Windows 桌面壳。Next.js 同时提供页面和音乐 API，需要运行 Node 服务，无需独立数据库。

[本轮审查与后续计划](REVIEW.md) · [部署](DEPLOY.md) · [Windows 桌面版](desktop/README.md)

## 本地开发

建议使用 Node.js 24 和 npm。在项目根目录执行以下命令。

```sh
npm ci
npm run dev
```

打开 [http://localhost:3000](http://localhost:3000)。若端口已占用，运行 `npm run dev:alt` 使用 3210。不同域名、端口或浏览器配置下的音乐库彼此独立。

### 生产预览

先关掉开发服务器，再执行构建。构建脚本会把 `public` 和 `.next/static` 一并复制到 `.next/standalone`，供 Web 和 Electron 复用。

```sh
npm run build
npm start
```

可用 `HOSTNAME` 和 `PORT` 指定监听地址和端口。例如在 PowerShell 中先执行 `$env:HOSTNAME = "127.0.0.1"` 可以把预览限制在本机。构建和播放沿用正常的 HTTPS 证书校验。

## 1.1.0 使用提示

- 点击播放栏或全屏歌词页歌手旁的音源名称，尝试切换平台。按歌名、歌手和时长匹配，读取新音源的媒体信息后才替换原音轨。切换只影响本次播放，不改变收藏归属和播放次数。重新打开应用时会按原曲重新取址。
- 在播放队列中搜索歌名、歌手、专辑。定位按钮清除筛选并滚到当前曲目，列表内可直接安排下一首。确认清空后只保留当前曲，停止沿原歌单续播。单曲循环仍遵循播放模式。

## 从发现到播放

- 首页有热歌榜、飙升榜、新歌榜。各榜独立加载和重试，支持播放全部、打乱顺序，以及从单曲开始沿列表续播。
- 聚合搜索支持键盘联想、按来源筛选、按页去重和手动加载更多。快的来源先显示。某个平台失败时，其余结果仍可点播。
- QQ 音乐首屏搜索超时或服务端出错时，会尝试公开联想和批量详情。界面会注明结果有限，可点重试获取完整搜索。搜索结果、歌词、音质和音频可用性由各平台分别决定。
- 单击序号或在桌面上双击歌曲行即可播放，触屏单击歌曲行。可通过「更多操作」安排下一首、加入歌单或拉黑。播放栏可打开队列和全屏歌词。
- 支持顺序、单曲循环、随机播放、倍速、定时关闭、均衡器和音质偏好。音源返回空地址时，会尝试匹配歌名与歌手的其他来源。匿名访问可能仅获试听、较低码率或无可用地址。
- 提供每日推荐、音乐漫游、深浅主题和性能模式。启用性能模式或系统减少动态效果后，背景动态画布停止运行。

### 快捷键

| 按键 | 功能 |
| --- | --- |
| 空格 | 播放或暂停 |
| ← / → | 后退或前进 5 秒 |
| Ctrl / Cmd + ← / → | 上一首或下一首 |
| Ctrl / Cmd + ↑ / ↓ | 调高或调低音量 |
| M | 静音或恢复 |

输入框、滑块、弹窗和其他交互控件优先使用自己的按键操作。

## 音乐库与备份

数据保存在当前站点的浏览器本地存储中。刷新后恢复曲目、队列和进度，等待你主动播放。多窗口之间同步收藏与黑名单。

在 **设置 → 数据与缓存** 中可导出或导入 JSON 文件。备份包含本地歌单、收藏、黑名单、播放记录和次数，不含音频文件、临时播放链接和设备偏好。

1. 换设备、浏览器或站点地址前，先导出并保管备份。
2. 选择不超过 16 MB 的备份文件，核对预览后确认合并。同 ID 或同名歌单追加缺少的曲目，保留本机顺序。重复歌曲的播放次数取较大值。最近播放最多保留 100 首，计数最多 300 项。
3. 有本机数据时，合并前会发起原库备份下载。若预览期间音乐库变化，会要求重新选择文件。旧备份中缺少启用状态的黑名单需手动勾选恢复。

应用内清除缓存会保留音乐库和设置。浏览器的「清除网站数据」会移除本机音乐库。PWA 缓存图标和断网说明页，搜索、播放和歌词仍需联网。

## 开发与验证

| 命令 | 用途 |
| --- | --- |
| `npm run check` | ESLint、TypeScript 类型检查、Node 单元测试 |
| `npm test` | 只运行 `tests/*.test.mjs`，用模拟响应验证平台适配与播放器状态 |
| `npm run build` | 生成生产版本和完整 standalone 目录 |
| `npm run test:e2e` | 用本机 Chrome 验证桌面和手机视口、真实音频解码、离线恢复和备份 |
| `npm run test:desktop` | 在独立配置下启动、验证并关闭 Electron 开发壳 |

浏览器和桌面测试先执行 `npm run build`。浏览器测试使用 3000 端口，建议保持空闲，测试结束会关闭它自己启动的服务。可用 `PLAYWRIGHT_CHANNEL=msedge` 切换到本机 Edge。桌面测试另需执行 `npm run electron:setup`。

真实音源检查默认关闭。以下 PowerShell 命令会搜索《晴天》，检查三家响应，在独立浏览器环境内静音播放网易云和酷狗样本，并把截图放在 `test-results`。结果会受网络、地区和上游服务影响。

```powershell
$env:FLOWSOUND_LIVE = "1"
npm run test:e2e
Remove-Item Env:FLOWSOUND_LIVE
```

## 维护入口

| 位置 | 主要职责 |
| --- | --- |
| [src/app/api/music](src/app/api/music) | 同源 API、参数校验、错误状态及缓存策略 |
| [src/lib/platforms](src/lib/platforms) | 各平台的搜索、播放地址和歌词适配 |
| [src/lib/api.ts](src/lib/api.ts) | 客户端请求、聚合、分页和结果缓存 |
| [src/lib/store.ts](src/lib/store.ts) | Zustand 播放意图、队列、续播与本地音乐库 |
| [src/lib/audio-player.ts](src/lib/audio-player.ts) | Howler 音频生命周期和进度 |
| [src/lib/library-backup.ts](src/lib/library-backup.ts) | 导入校验、预览、合并与回滚 |
| [public/sw.js](public/sw.js) | PWA 静态资源及断网导航 |
| [desktop/main.cjs](desktop/main.cjs) | Electron 窗口、托盘、媒体键和内嵌服务 |

`/api/music` 的 `fn` 支持 `search`、`suggest`、`song/url`、`lyric`、`playlist/detail`。平台值为 `netease`、`qq`、`kugou`。榜单、歌单、歌手、专辑和在线评论目前使用网易云数据。

## 许可

MIT License
