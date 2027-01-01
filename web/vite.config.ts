import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Fonts stay as files: the server's security policy allows only its own files, not inlined ones.
export default defineConfig({
  plugins: [react()],
  build: { assetsInlineLimit: 0 },
  server: { proxy: { "/api": "http://127.0.0.1:4700" } },
});
