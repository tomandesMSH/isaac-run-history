import { defineConfig } from "vite";

// Relative base so the built site works from any folder on tomandes.eu.
export default defineConfig({
  base: "./",
  server: { fs: { allow: [".."] } }, // the start page shows ../docs/screenshots
  build: { outDir: "dist", sourcemap: false },
});
