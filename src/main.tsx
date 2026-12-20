import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import { App } from "./App";
import { DesktopLyricsWindow } from "./components/desktop-lyrics";

const isLyricsWindow =
  typeof window !== "undefined" &&
  new URLSearchParams(window.location.search).get("window") === "lyrics";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {isLyricsWindow ? <DesktopLyricsWindow /> : <App />}
  </StrictMode>
);
