import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/sometype-mono/wght.css";
import "./styles.css";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { Site } from "./site.tsx";
import { demoSource, serverSource } from "./source.ts";
import { applyTheme } from "./theme.ts";

applyTheme();

/** "/demo" is the demo, "/app" your own agent, and everything else the website. */
function start(): ReactNode {
  switch (location.pathname.split("/")[1]) {
    case "demo": return <App base="/demo" source={demoSource()} />;
    case "app": return <App base="/app" source={serverSource} />;
    default: return <Site />;
  }
}

createRoot(document.querySelector("#root")!).render(<StrictMode>{start()}</StrictMode>);
