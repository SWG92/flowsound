# FlowSound 开发与工作流规范

本项目为 **Tauri 2 (Rust) + Vite + React 19** 桌面与网页双端音乐播放器（Web 端兼容 Vercel Serverless API）。不要参考或引入旧版 Next.js / Electron 约定。

## 技术栈与常用命令

Windows PowerShell 5.1 请使用 `npm.cmd` / `npx.cmd`；执行 Rust 命令前确保 `$env:USERPROFILE\.cargo\bin` 在 `PATH` 中。

| 用途 | 命令 | 说明 |
| --- | --- | --- |
| 日常热更新验收 | `npm.cmd run dev` | 端口 `1420`，浏览器 0 秒热更新验收 |
| Web 生产预览 | `npm.cmd run preview` | 端口 `3000`（Playwright baseURL） |
| 极速前端检查 | `npm.cmd run check` | `tsc --noEmit` + Node 单元测试（约 2 秒） |
| 生产构建 | `npm.cmd run build` | TypeScript 检查 + Vite 构建 |
| 浏览器 E2E | `npx.cmd playwright test` | 可加单个 spec 文件定向执行 |
| 真实音源冒烟 | `npm.cmd run test:live` | 仅改动音源解析或做性能验收时执行 |
| Rust 单元测试 | `cargo test --lib` | 仅改动 `src-tauri` 时执行 |
| 桌面安装包 | `npm.cmd run tauri:build` | 仅发版/升级桌面端时执行（Windows x64 NSIS） |

## 两档开发与验证节奏

### 1. 日常快速迭代（默认模式，不自动打包升级）
- **开发与验收**：优先使用浏览器 `http://127.0.0.1:1420`（`npm.cmd run dev`）进行热更新即时验收，避免每轮小改动都耗时打包安装；不自动递增版本号、不自动触发 `tauri:build` 与桌面覆盖安装。
- **分级测试**：
  - 每次前端改动必跑 `npm.cmd run check`（约 2 秒）；
  - 改动了 `src-tauri` Rust 代码时加跑 `cargo test --lib`；
  - 涉及核心交互或 UI 布局改动时按需跑对应 Playwright 用例（如 `npx.cmd playwright test e2e/app.spec.ts`）；
  - 仅在改动音源解析逻辑或做性能专项时跑 `npm.cmd run test:live` 并在 `REVIEW.md` 记录对比数据。

### 2. 发版与桌面升级（用户明确要求「打包升级 / 发版 / 推送」时执行）
- **全量验收**：运行 `npm.cmd run check`、`cargo test --lib`（如有 Rust 改动）、`npm.cmd run build`、`npx.cmd playwright test`，涉及大幅 UI 改动时目视核对深浅主题与窄屏截图。
- **版本与安装包更新**：同步递增 8 处版本号（`package.json`、`package-lock.json`、`src/lib/constants.ts`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`index.html`、`public/manifest.json`），构建 Windows NSIS 安装包并更新 `release/FlowSound-Setup-latest.exe`。
- **原目录无损升级**：先备份 `%APPDATA%\com.swg92.flowsound` 音乐库并临时保留可回退安装包，直接在原目录静默覆盖安装（无需再次询问），保留桌面快捷方式及本地数据，实机启动核对版本与数据后，仅保留 `release/` 下最新一份安装包，清理临时打包目录和回退包，保留音乐库备份（不对外发布安装包）。
- **提交推送**：仅暂存本轮相关文件（不要提交未跟踪的 `.idea/`），提交并推送至 GitHub `master` 分支。

## 工程底线（始终遵守）

- **模块化优先**：新增功能优先拆分为职责单一的独立模块，避免继续向 `providers.rs`、`full-player.tsx`、`store.ts`、`library-view.tsx`、`lib.rs`、`player-bar.tsx` 等大文件堆砌无关逻辑。
- **音源请求规范**：禁止超时取消后对同一原平台重复发请求；保留单飞复用、`AbortOnDrop` 取消无效在途任务、动态健康评分与失败熔断。
- **数据安全与一致性**：双端音乐库同步（`localStorage` ↔ `library.json`）必须通过 `flowsound_library_meta`（`updatedAt` + `revision`）对账或无损增量合并，禁止旧快照盲覆盖新数据；写盘前保留 `library.bak.json` 滚动备份。
- **UI 一致性**：统一使用 `src/styles/app.css` 语义设计令牌（色阶、`--radius-*`、`--ease-smooth`、`h-9 rounded-xl` 主操作按钮与 ≥ 32px 图标触控区），保持深浅双主题高对比、窄屏（≤ 820px）可用与清晰 `:focus-visible` 焦点环。
- **多 Agent 协作**：并行委派时须划清唯一可写文件边界，禁止重叠修改同一文件；由主 Agent 统一审查集成、测试与发布。

## 收工规则（每天最后一次收工总结必做）

- 停掉所有后台 `dev` / `preview` 任务，清理本项目残留 `node` 进程，确认端口 **`1420` 与 `3000`** 均已释放，并在收工总结中报告服务器状态。
