# FlowSound 开发与工作流规范

本项目已迁移为 **Tauri 2 (Rust) + Vite + React 19** 桌面与网页双端音乐播放器（Web 端兼容 Vercel Serverless API）。不要参考或引入旧版 Next.js / Electron 约定。

## 技术栈与常用命令

Windows PowerShell 5.1 请使用 `npm.cmd` / `npx.cmd`；执行 Rust 命令前确保 `$env:USERPROFILE\.cargo\bin` 在 `PATH` 中。

| 用途 | 命令 | 说明 |
| --- | --- | --- |
| Web 开发服务 | `npm.cmd run dev` | 端口 `1420`（Tauri devUrl） |
| Web 生产预览 | `npm.cmd run preview` | 端口 `3000`（Playwright baseURL） |
| 前端检查 | `npm.cmd run check` | `tsc --noEmit` + Node 单元测试 |
| 生产构建 | `npm.cmd run build` | TypeScript 检查 + Vite 构建 |
| 浏览器 E2E | `npx.cmd playwright test` | 模拟上游，涵盖主流程与快切稳定性 |
| 真实音源冒烟 | `npm.cmd run test:live` | 真实网络请求各平台，统计耗时与可用性 |
| Rust 单元测试 | `cargo test --lib` | 在 `src-tauri` 下执行 |
| 桌面开发 | `npm.cmd run tauri:dev` | 启动 Tauri 2 桌面调试窗口 |
| 桌面安装包 | `npm.cmd run tauri:build` | 构建 Windows x64 NSIS 安装包 |

> 若本机安装了 `clippy` / `rustfmt`，Rust 改动提交前建议一并运行 `cargo clippy` 与 `cargo fmt --check`。

## 质量、模块化与数据安全规范

- **改动即测**：每次改动后必须通过 `npm.cmd run check`、相关 `cargo test --lib` 以及 Playwright 浏览器实测；涉及音源解析时运行 `npm.cmd run test:live`；桌面版变更须在已安装程序中实机启动核验。
- **模块化优先**：新增能力优先拆分为职责单一的独立模块（如 `source_health.rs`、`library-sync.ts`），避免继续向 `providers.rs`、`full-player.tsx`、`store.ts`、`library-view.tsx`、`lib.rs`、`player-bar.tsx` 等大文件堆砌无关逻辑。
- **音源请求规范**：避免对同一上游平台超时后取消并重复发起相同请求；保留单飞复用、`AbortOnDrop` 取消无效在途任务、动态健康评分与失败熔断。
- **数据安全与一致性**：双端音乐库同步（WebView `localStorage` ↔ 桌面 `library.json`）必须通过 `flowsound_library_meta`（`updatedAt` + `revision`）对账或在不确定时执行无损增量合并，禁止无条件用旧快照覆盖新数据；写入磁盘前保留 `library.bak.json` 滚动备份。
- **多 Agent 协作规范**：
  - 并行委派前由主 Agent 明确划分模块负责人与**唯一可写文件边界**，严禁多个 Agent 同时编辑同一文件，严禁覆盖他人已有未提交改动。
  - 子 Agent 仅负责各自边界内的编码与局部验证，不擅自递增版本、不触发安装升级、不执行 `git commit` / `git push`。
  - 统一由主 Agent 审查全部 diff、解决集成问题、执行全量测试与截图验收，并完成打包发布。
- **UI 设计规范**：
  - 统一使用 `src/styles/app.css` 定义的语义设计令牌（色阶、`--radius-sm/md/lg/xl` 圆角体系、`--ease-smooth` 动效曲线、统一 `h-9 rounded-xl` 主操作按钮与 ≥ 32px 图标触控区）。
  - 严格保持克制极简、深浅双主题高对比度自适应、窄屏（≤ 820px）响应式可用，所有交互元素保留清晰的 `:focus-visible` 焦点环与明确状态反馈。
  - 涉及视觉或布局改动必须通过 Playwright 生成深浅双主题、全屏页与窄屏截图并目视审查通过。
- **性能验收规范**：
  - 每轮性能优化或重大架构调整（如评估原生 Rust 音频引擎 / SQLite）必须在 `REVIEW.md` 记录优化前后的实测对比数据，覆盖前端产物与安装包体积、冷启动/测试耗时、高频切歌稳定性，以及真实音源的原平台直出率、兜底率、流可达性与 P50/P95 延迟，不凭主观推断。

## 收工与发布约定（用户长期要求）

- **收工规则**：每天的最后一次收工总结必须包含关闭本地开发/生产服务器——停掉所有后台 `dev` / `preview` 任务、清理本项目残留 node 进程、确认端口 **`1420` 与 `3000`** 均已释放，并在总结中报告服务器状态。
- **提交推送**：完成一批修复/优化后仅暂存本轮相关文件（不要提交未跟踪的 `.idea/`），提交并推送到 GitHub（`master` 分支）。
- **桌面版随迭代更新（用户长期要求）**：每轮优化验证通过后同步递增 Web 和桌面版本号（`package.json`、`package-lock.json`、`src/lib/constants.ts`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`、`index.html`、`public/manifest.json`），构建 Windows NSIS 安装包，更新项目 `release` 目录下的最新版安装包。备份现有音乐库，升级期间临时保留可回退的安装包，直接在原目录安装新版，无需再次询问。保留桌面快捷方式及本地数据，实测已安装程序并核对版本与数据，报告安装结果。升级验证成功后仅保留 `release` 下的一份最新安装包，清理本轮临时打包目录和旧版安装包，保留音乐库备份。此约定不包含对外发布安装包。
