// Node 原生 TypeScript 测试复用项目的 @/* 别名与省略扩展名的本地导入。
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";

const src = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      specifier = new URL(specifier.slice(2), src).href;
    }
    if (specifier.startsWith("file:") || specifier.startsWith(".")) {
      const url = new URL(specifier, context.parentURL);
      if (url.href.startsWith(src.href)) {
        for (const suffix of [".ts", "/index.ts"]) {
          const candidate = new URL(url.href + suffix);
          if (existsSync(candidate)) {
            return { ...nextResolve(candidate.href, context), format: "module-typescript" };
          }
        }
      }
    }
    return nextResolve(specifier, context);
  },
});
