# FlowSound 2.0 · 极简沉浸桌面音乐播放器

基于 **Tauri v2 (Rust) + Vite + React 19** 构建的轻量化桌面音乐播放器。聚合网易云音乐、QQ 音乐、酷狗音乐、自定义外部音源及本机无损曲库，无需 Electron 与内嵌 Node 服务。

## 2.0.0 核心升级

- **Tauri v2 + Rust 桌面壳**：彻底移除 Electron 与内嵌 Next.js 服务，安装包由 ~134 MB 降至 ~10 MB 级，冷启动更快、内存更低，内置本地 HTTP Range 音频流代理（全平台均衡器免 CORS 报错）。
- **极简 + 沉浸视觉重做**：深色曜石/浅色雪白双主题与 4 组单色强调，贴边桌面网格与对称三栏底栏；全新 Apple Music 风格全屏沉浸双栏（左栏齐宽自洽播控台 + 右栏通高上三分之一锚定高对比歌词 + 深邃提取色流体氛围）。
- **音源能力全面扩展**：
  - **本地音乐扫描**：通过 Rust `lofty` 直读本机 `MP3 / FLAC / WAV / M4A / OGG` 标签与内嵌专辑封面，原生 Range 流零延迟无损播放。
  - **自定义外部音源 / 解灰接口**：支持在「音源与设置」中配置自定义 HTTP 接口模板并一键测试连接。
  - **本机平台账号 Cookie（可选）**：仅存于本机 `appData/sources.json`（不随备份导出），可解锁个人已有网易云/QQ 会员曲库与高音质。
- **快切防卡死播放引擎**：VIP/试听秒弃不空等、原平台 750ms 领先 + 全平台与自定义源并行竞速（单曲硬超时 3s）、4.2s 起播超时看门狗与 10 分钟死链熔断缓存，跨平台模糊录音评分匹配。
- **无损数据迁移**：首次启动自动迁移旧版 Electron（`%APPDATA%\flowsound-desktop\library.json`）中的收藏、历史、歌单与播放次数。

## 开发与构建

需要 Node.js 20+ 与 Rust (`rustup` / `cargo`)。

```sh
npm install
npm run check          # TypeScript 类型检查 + 单元测试
npm run build          # Vite 生产构建
npm run test:e2e       # Playwright 浏览器端到端实测
npm run tauri:dev      # 启动 Tauri v2 桌面开发版
npm run tauri:build    # 构建 Windows NSIS 安装包
```

## 许可

MIT License
