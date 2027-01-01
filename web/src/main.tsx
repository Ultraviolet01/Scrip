import "@fontsource-variable/fraunces/opsz.css";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/hanken-grotesk";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { Landing } from "./landing.tsx";
import { demoSource, serverSource } from "./source.ts";
import { applyTheme } from "./theme.ts";

applyTheme();

const [, top] = location.pathname.split("/");
const page = top === "demo" ? <App source={demoSource()} base="/demo" /> : top === "app" ? <App source={serverSource} base="/app" /> : <Landing />;
createRoot(document.getElementById("root")!).render(<StrictMode>{page}</StrictMode>);
