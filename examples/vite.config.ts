import { defineConfig } from "vite";

export default defineConfig({
  resolve: {
    alias: {
      "@/": decodeURIComponent(new URL(".", import.meta.url).pathname),
    },
  },
  server: {
    port: 11212,
  },
});
