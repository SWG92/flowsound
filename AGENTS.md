<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# 工作流约定（用户要求）

- **收工规则**：每天的最后一次收工总结必须包含关闭本地开发/生产服务器——停掉后台 `npm start` 任务、清理残留 node 进程、确认端口 3000 释放，并在总结中报告服务器状态。
- **改动即测**：每次改动后在浏览器里实测通过才交付，交付时说明验证内容。
- **提交推送**：完成一批修复/优化后提交并推送到 GitHub（master 分支）。
- **桌面版随迭代更新（用户长期要求）**：每轮优化验证通过后同步递增 Web 和桌面版本号，构建 Windows 安装包，更新项目 release 目录下的最新版安装包。备份现有音乐库，升级期间临时保留可回退的安装包，直接在原目录安装新版，无需再次询问。保留桌面快捷方式及本地数据，实测已安装程序并核对版本与数据，报告安装结果。升级验证成功后仅保留 release 下的一份最新安装包，清理本轮临时打包目录和旧版安装包，保留音乐库备份。此约定不包含对外发布安装包。
