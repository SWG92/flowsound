import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";

// 主动注销 v1.x 网页端遗留的旧版 Service Worker 并清理过期 Cache Storage，防止一直命中旧图标与旧静态资源
if (typeof window !== "undefined" && !("__TAURI_INTERNALS__" in window)) {
  try {
    if ("serviceWorker" in navigator) {
      void navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
    }
    if ("caches" in window) {
      void caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .catch(() => {});
    }
  } catch { /* ignore */ }
}

const isLyricsWindow =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("window") === "lyrics";

async function bootstrap() {
  const root = createRoot(document.getElementById("root")!);
  if (isLyricsWindow) {
    const { DesktopLyricsWindow } = await import("./components/desktop-lyrics");
    root.render(
      <StrictMode>
        <DesktopLyricsWindow />
      </StrictMode>
    );
  } else {
    const { isTauri, getStreamBase } = await import("./lib/backend");
    if (isTauri()) {
      const { setCoverProxyBase } = await import("./lib/utils");
      await Promise.race([
        getStreamBase()
          .then((base) => {
            if (base) setCoverProxyBase(base);
          })
          .catch(() => {}),
        new Promise((r) => setTimeout(r, 800)),
      ]);
    }
    const { App } = await import("./App");
    root.render(
      <StrictMode>
        <App />
      </StrictMode>
    );
  }
}

void bootstrap();
