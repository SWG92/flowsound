# FlowSound 部署指南

FlowSound 使用 Next.js 的服务端渲染、Cookie 和 `/api/music` 路由。部署目标需要 Node 运行时及到三家音乐平台的 HTTPS 访问能力。静态文件托管无法单独运行音乐 API。

## 自托管

1. 使用 Node.js 24 执行 `npm ci`、`npm run check`、`npm run build`。
2. 完整复制 `.next/standalone` 目录，包含隐藏目录 `.next/static`、`public` 及运行时依赖。构建和运行环境应使用兼容的系统与 CPU 架构。
3. 在复制后的目录运行 `node server.js`，或在原仓库根目录执行 `npm start`。用 `HOSTNAME` 和 `PORT` 指定监听地址与端口。
4. 在公网入口配置 HTTPS、请求速率限制及超时。保持 HTTPS 证书校验，企业代理场景可用 `NODE_EXTRA_CA_CERTS` 补充可信 CA。不要上传本地密钥、令牌或用户数据。

## EdgeOne Pages

在 [控制台](https://console.cloud.tencent.com/edgeone/pages) 导入仓库，选择支持服务端路由的 Next.js 构建环境，设置构建命令 `npm run build`。发布前在预览环境检查以下项目。若使用 CLI，仓库保留了 `npm run edgeone` 部署命令，需要提前安装 CLI、登录并确认目标项目。

## 发布验收

- [ ] 首页三张榜单独立加载，出现故障时能重试。
- [ ] 搜索三家来源，确认部分失败有提示、其他来源可用。
- [ ] 点击播放并核对音频进度、暂停、切歌、歌词和跨域音源访问。
- [ ] 生产域名通过 HTTPS 正确返回 `/sw.js`、图标和离线页。CDN 遵守 API 返回的缓存策略。
- [ ] 验证本地收藏、歌单、导出和恢复。更换域名、端口或协议前，在旧地址导出备份。
- [ ] 检查桌面与手机浏览器的布局、触控和后台播放。

Windows 桌面版内置独立 Node 服务，打包说明见 [desktop/README.md](desktop/README.md)。
