import { cp } from "node:fs/promises";

// next build 不会把 public 和 .next/static 放进 standalone。
// Web 生产启动与未打包的 Electron 预览共用同一个完整产物。
await Promise.all(["public", ".next/static"].map((dir) =>
  cp(dir, `.next/standalone/${dir}`, { recursive: true })
));
