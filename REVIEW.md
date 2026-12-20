# FlowSound 复工审查与迭代记录

2026-12-20 · **2.10.0** 落实外部架构审查 P0 / 关键 P1 建议，保留 Tauri 2 (Rust) + Vite + React 19 主架构，聚焦音源响应引擎重构、双端数据一致性加固、开发规范更新与独立专项测试基线。

## 2.10.0 架构优化与性能/音源实测基准

### 已落地改动

| 领域 | 模块 | 核心改动 |
| --- | --- | --- |
| 开发规范 | [AGENTS.md](AGENTS.md) | 全面更新为 Tauri 2 + Rust + Vite + React 19 规范，明确 `1420` / `3000` 端口、模块化、双端同步与版本升级约定 |
| 音源健康引擎 | [source_health.rs](src-tauri/src/source_health.rs) | 独立模块实现动态健康评分（解析 45% + 起播 55% − 延迟/连败惩罚）、4 连败 45s 软熔断、动态领先窗口（550/240/0ms）、备选健康排序、`InFlightResolve` 并发单飞复用及 `TaskGuard`（RAII `AbortOnDrop`） |
| 音源竞速修复 | [providers.rs](src-tauri/src/providers.rs) | 重写 `resolve_audio_fast`：自动模式原平台仅发起**一次**请求，领先窗口超时后不取消也不重发，胜出或超时立即 `abort_all()` 取消其余在途任务 |
| 起播反馈与诊断 | [audio-player.ts](src/lib/audio-player.ts) · [source-health-card.tsx](src/components/source-health-card.tsx) | 上报真实起播成功率与延迟至 Rust；设置页新增桌面端音源健康诊断卡片（评分、解析/起播率、延迟、熔断状态与重置） |
| 双端数据一致性 | [library-sync.ts](src/lib/library-sync.ts) · [desktop-library.ts](src/lib/desktop-library.ts) · [config.rs](src-tauri/src/config.rs) | 新增 `flowsound_library_meta`（`updatedAt` + `revision`）对账、磁盘更新防覆写、缺少 meta 时无损增量合并（兼容 `bilibili`）及 `library.bak.json` 滚动备份 |
| 独立专项测试 | [library-sync.test.mjs](tests/library-sync.test.mjs) · [providers.test.mjs](tests/live/providers.test.mjs) · [rapid-switch.spec.ts](e2e/rapid-switch.spec.ts) | 新增双端对账单测、真实音源在线冒烟耗时基准（`npm.cmd run test:live`）及 Playwright 连续快切稳定性测试 |

### 实测基线数据（2026-12-20）

- **构建产物体积**：Vite 主 JS 包 `502.20 kB`（gzip `143.17 kB`），CSS `79.65 kB`（gzip `13.02 kB`）；Windows x64 NSIS 安装包 `FlowSound-Setup-latest.exe` 为 `4,181,037` 字节（约 `3.99 MiB`）。
- **自动化测试通过数**：Node 单元测试 **30/30**、Rust 单元测试 **7/7**（0.28s）、Playwright E2E **2/2**（`app.spec.ts` 13.3s + `rapid-switch.spec.ts` 1.4s）。
- **真实音源冒烟基准（`npm.cmd run test:live`，搜索「周杰伦 晴天」）**：

| 探测项 | HTTP | 搜索/榜单耗时 | 命中数 | 取址成功 | 取址耗时 | 实际来源 |
| --- | --- | ---: | ---: | --- | ---: | --- |
| `playlist/hot` | 200 | 2843 ms | 36 | — | — | 样本「两 难」 |
| `search+netease` | 200 | 794 ms | 5 | `true` | 241 ms | `netease` |
| `search+kugou` | 200 | 1636 ms | 5 | `true` | 3934 ms | `bilibili` 兜底 |
| `search+qq` | 200 | 1946 ms | 4 | `true` | 5413 ms | `bilibili` 兜底 |
| `search+bilibili` | 200 | 679 ms | 5 | `true` | 0 ms | `bilibili` |

- **后续路线**：
  1. **2.11.0（P0）**：参考 YesPlayMusic / SPlayer / MoeKoeMusic / Cider 深度打磨 UI 细节与交互一致性，并按功能拆分 `full-player.tsx` / `player-bar.tsx` / `library-view.tsx`；
  2. **2.12.0（P1）**：按音源平台拆分 `providers.rs`、拆分 `store.ts` 与 `lib.rs`；
  3. **2.13.0（P1）**：评估并推进桌面音乐库 SQLite 统一存储与平滑迁移；
  4. **3.0.0（P2）**：在实测内存/CPU/首响基线之上评估原生 Rust 音频引擎（WASAPI / 精确无缝切歌）。

---

2026-12-17 · 从 `261d03b` 开始审查。保留原有玻璃主题、三平台匿名接入、本地音乐库和 Windows 桌面壳。优先解决搜索不可用、播放意图丢失和本地数据被覆盖的问题。

## 1.3.0 复查与后续优先级

本次按播放行为拆分模块。保留 Next.js、Zustand、Howler 和现有虚拟列表。队列顺序与来源续播规则集中到 [playback-order.ts](src/lib/playback-order.ts)，播放设置、睡眠计时、进度拖动分别维护，移除了没有入口的旧歌词弹窗。现有全屏歌词、评论及翻译入口保留。

- **性能基线**。本机 Chrome 生产构建，1280 × 800，5000 首模拟收藏，恢复暂停快照，禁用 Service Worker，在网络空闲后读取脚本资源的 decodedBodySize。1.2.0 为 868,056 字节，1.3.0 为 815,800 字节。首屏可见区域及缓冲共渲染 19 行。运行 `npm run test:e2e -- performance` 可复测。脚本字节数只能说明此次页面的加载量，不能推算启动时间或内存降幅。
- **播放一致性**。覆盖移除队尾后续播、单曲循环手动切歌、定时渐弱期间调音量、静音恢复、全屏队列分层关闭。使用模拟音频验证进度和队列，也单独运行公开音源在线测试。
- **下一步优先处理数据可靠性**。给本地存储配额耗尽增加明确提示。用版本化备份验证从数字 ID 到平台与原生 ID 组合键的迁移，确保旧收藏、黑名单与次数可回滚，再评估大库异步存储。
- **再测播放首响**。按平台区分搜索、取址和首次解码耗时，分别观察中位数和慢请求。QQ 主搜索偶发降级至联想结果，不能把有搜索结果直接计作可播放。
- **界面继续收敛**。保留桌面一键控制，优先覆盖窄窗口、系统缩放、高对比主题与键盘焦点顺序。后续可在桌面版增加一次性退出入口，减少升级时对关闭偏好的干扰。

## 早期复工记录

### 主要发现和改动

| 优先级 | 原有问题 | 已落实的改动 | 回归入口 |
| --- | --- | --- | --- |
| 高 | 音乐平台返回错误时显示空列表，失败结果可能被缓存 | 校验 HTTP、业务码和响应结构，区分无结果与超时。并发相同请求共享结果，失败、残缺歌单和空播放地址不缓存 | [API](tests/api.test.mjs) |
| 高 | 慢来源拖住聚合搜索，切换关键词后旧结果可能覆盖新结果 | 各来源独立显示。请求取消、跨页去重、失败重试、已结束来源停止翻页，保留可用结果 | [搜索](e2e/discovery.spec.ts) |
| 高 | QQ 主搜索间歇性失败，酷狗封面重复 | 首屏超时或服务错误时用 QQ 公开联想和批量详情，注明结果有限。酷狗读取真实封面模板 | [来源适配](tests/providers.test.mjs) |
| 高 | 歌词延迟阻塞播放，快速切歌或暂停时过期回包误起播 | 播放地址与歌词独立处理。按当前曲目和请求检查归属，取消加载、换音质、刷新续播保留用户操作 | [播放](e2e/playback.spec.ts) |
| 高 | 下一首重复、失效歌曲卡住、拉黑后旧队列仍继续播放 | 按平台和原生 ID 定位当前曲。顺序或随机候选按实际播放方向处理，最多尝试一轮，所有来源均断网时停止 | [队列](tests/playback.test.mjs) |
| 高 | 直接导入覆盖音乐库，清缓存可能误删偏好，收藏失败仍显示成功 | 文件校验、差异预览、增量合并、原库备份与写入失败回滚。限定可清理键，收藏和黑名单跨标签页同步 | [音乐库](tests/library-backup.test.mjs) |
| 高 | 启动脚本和桌面服务曾关闭 TLS 校验 | 恢复默认校验，限制主窗口导航，隔离预加载桥。升级 Next.js、React 及相关依赖 | [桌面](tests/desktop.smoke.mjs) |
| 中 | 首页榜单互相等待，小屏操作依赖悬停，短窗口侧栏被裁剪 | 各榜独立渲染和重试，手机菜单与行内按钮可直接操作，搜索建议支持键盘和中文输入法 | [发现页](e2e/discovery.spec.ts) |
| 中 | 切换性能模式后画布仍可能运行，离线导航与音频请求相互影响 | 降低动画或开启性能模式时卸载画布。仅处理同源图标和断网导航，保留音频分段请求 | [离线恢复](e2e/offline.spec.ts) |
| 中 | 生产启动方式与 standalone 产物不一致，桌面预览可能缺少静态资源 | 构建时补齐资源，Web 与 Electron 使用同一份服务产物，新增本地检查、浏览器和桌面启动测试 | [运行指南](README.md) |

### 首轮验收结果

- `npm run check` 通过，包含 ESLint、类型检查及 35 项单元测试。根目录和 desktop 的 npm 锁文件均通过安装预演。
- `npm run build` 通过。启用 `FLOWSOUND_LIVE=1` 的 Chrome 测试 12 项通过，其中 11 项可重复执行，1 项依赖真实音源。真实播放检查覆盖网易云榜单与酷狗搜索结果的静音起播、进度前进和暂停。
- Electron 开发壳与 Windows x64 解包版分别通过启动检查。使用本机 Electron 45.3.2 生成未签名 NSIS 测试包，未在系统中安装、升级或发布。

## 如何理解测试结果

- 本地回归使用隔离的浏览器存储、模拟上游响应和可解码的静音 PCM。可重复测试网络失败、慢歌词、暂停定位、切歌和备份异常。
- [在线检查](e2e/live.spec.ts) 单独启用，连接真实上游。观察浏览器播放进度及暂停状态，无法据此判断扬声器音质或整曲是否可播。
- 本次实测 QQ 音乐公开主搜索曾超时并返回服务错误。搜索《晴天》时，公开联想和批量详情返回了 3 条通过初筛的结果。匿名取址仍可能返回空地址。平台结果随时间、区域与曲目变化。
- Electron 启动测试使用隔离目录。托盘常驻、系统媒体键、多显示器、签名安装和自动更新仍需发布前分别验证。

## 依赖与发布边界

- 本轮使用 Node.js 24.22、Next.js 16.5.3、React 19.2.9。构建时使用 Webpack 和 standalone 输出。
- Web 和 desktop 目录分别运行 `npm audit --omit=dev`，运行时依赖均为 0 项告警。根目录全量检查仍有 10 项中等级别告警，来自 electron-builder 依赖链使用的旧版 glob。避免强行替换不兼容的 glob 主版本，待打包工具迁移后复核。
- `package.json` 的 overrides 指定了构建依赖使用的 semver、brace-expansion、minimatch 和 tar 版本，desktop 目录单独约束更新器使用的 semver。更新打包工具时检查能否移除这些约束，再执行安装包构建及启动测试。

### 早期建议

1. **优先改善可播放性。** 定期按平台记录搜索成功、取址成功和起播成功三项指标，避免把搜索命中当成可播放。若有授权的账号接口，再接入对应的认证和音质能力。保留匿名模式及显式失败提示。
2. **安全演进旧数据。** 部分旧收藏、计数和黑名单仍以数字 ID 为键，跨平台散列存在碰撞可能。先设计版本化迁移和回滚测试，再把音乐库改为平台加原生 ID 的组合键。大歌单可迁至 IndexedDB，降低同步序列化开销。当前版本继续兼容旧键。
3. **验证真实设备。** 扩展 iOS Safari、Android 实机和低配 Windows 的长时间播放、锁屏、蓝牙、后台恢复与内存测试。浏览器改变视口无法覆盖这些行为。
4. **完善发布验证。** 将稳定的本地用例接入持续集成，联网检查与常规检查分开。上线前为服务入口配置限流和按来源的错误统计，并逐步验证安装升级与回退。
