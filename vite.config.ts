import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { flowsoundWebApiPlugin } from "./server/web-api.mjs";

export default defineConfig({
  plugins: [react(), tailwindcss(), flowsoundWebApiPlugin()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: "127.0.0.1",
  },
  build: {
    outDir: "dist",
    target: "es2022",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, "/");
          if (!norm.includes("node_modules")) return;
          if (norm.includes("lucide-react")) return "icons";
          if (
            norm.includes("/react/") ||
            norm.includes("/react-dom/") ||
            norm.includes("/scheduler/") ||
            norm.includes("/zustand/") ||
            norm.includes("@tanstack/react-virtual")
          ) {
            return "vendor";
          }
        },
      },
    },
  },
});
