import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** Where `npm run dashboard` listens, for working on the pages with `npm run dev`. */
const SCRIP = "http://127.0.0.1:4700";

export default defineConfig({
  plugins: [react()],
  // Nothing may be written into the page itself: Scrip's security policy only loads files of its own.
  build: { assetsInlineLimit: 0 },
  server: { proxy: { "/api": { target: SCRIP } } },
});
