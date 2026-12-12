import { fileURLToPath } from "node:url";

import { defineConfig } from "vite-plus";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    ssr: true,
    target: "node22",
    outDir: ".output/server/maintenance",
    rollupOptions: {
      input: fileURLToPath(
        new URL(
          "./src/server/maintenance/modelPoolTransition.entry.ts",
          import.meta.url,
        ),
      ),
      output: {
        entryFileNames: "model-pool-transition.mjs",
      },
    },
  },
});
