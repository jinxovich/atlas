import { createRoot } from "react-dom/client";
import "@fontsource-variable/montserrat";
import "@fontsource-variable/montserrat/wght-italic.css";
import "maplibre-gl/dist/maplibre-gl.css";
import "./styles.css";
import "./motion.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(<App />);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/worker.js").catch(() => {});
  });
}
