# FlowSound 部署与构建指南

FlowSound 采用软件产品线（SPL）架构，共享同一套核心 React + TypeScript 前端资产，支持两个部署形态：

## 1. Web 网页版（Vercel / 自托管）

- **前端构建**：Vite 6 + React 19，产物输出至 `dist/`。
- **服务端 API**：`api/music.js`、`api/music/comments.js` 与 Vite 中间件共用 `server/web-api.mjs` 零依赖实现，提供发现榜单、多平台搜索、乐评与 LRC 歌词解析。
- **Vercel 部署**：仓库根目录已包含 `vercel.json`（指定 `"framework": "vite"` 与 `"outputDirectory": "dist"`）。若此前 Vercel 项目曾使用 Next.js 预设，请在 Vercel Project Settings → Build & Development Settings 中确认 Framework Preset 为 **Vite**（或保持默认由 `vercel.json` 覆盖）。
- **本地预览**：
  ```bash
  npm ci
  npm run check
  npm run build
  npm run preview
  ```
  访问 `http://127.0.0.1:3000`。

## 2. Windows 桌面版（Tauri v2 + Rust）

- 内置 Rust 异步多源解析引擎、本地流代理、离线下载引擎与独立透明置顶桌面歌词窗，无 Electron 运行时残余。
- 本地打包：
  ```bash
  npm run tauri:build
  ```
  安装包输出于 `src-tauri/target/release/bundle/nsis/`。
