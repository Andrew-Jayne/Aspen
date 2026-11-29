import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    // "@/" is the examples root, so imports read the same from any folder:
    // import { grove } from "@/grove.ts";
    alias: {
      "@/": decodeURIComponent(new URL(".", import.meta.url).pathname),
    },
  },
  server: {
    port: 11212,
  },
});
