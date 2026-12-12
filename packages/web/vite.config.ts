import { fileURLToPath } from "node:url";

import { getConfig } from "@lingui/conf";
import { lingui, linguiTransformerBabelPreset } from "@lingui/vite-plugin";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { imagetools } from "vite-imagetools";
import { defineConfig, lazyPlugins } from "vite-plus";

const packageDir = fileURLToPath(new URL(".", import.meta.url));
const linguiConfig = getConfig({ cwd: packageDir });
const linguiPlugins = () => [
  lingui({ cwd: packageDir }),
  babel({
    cwd: packageDir,
    presets: [
      linguiTransformerBabelPreset({ linguiConfig }, { cwd: packageDir }),
    ],
  }),
];

export default defineConfig({
  test: {
    projects: [
      {
        // Use only the test plugins, not the app plugins (TanStack Start, devtools, Nitro, Tailwind).
        extends: false,
        plugins: lazyPlugins(() => [react(), ...linguiPlugins()]) ?? [],
        resolve: { tsconfigPaths: true },
        test: {
          include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
          env: {
            VITE_ORIGIN: "https://test.local",
          },
          globalSetup: ["./src/server/testGlobalSetup.ts"],
          testTimeout: 20000,
          environment: "jsdom",
        },
      },
    ],
  },
  server: {
    port: 3000,
    strictPort: true,
  },
  plugins:
    lazyPlugins(() => [
      devtools(),
      tailwindcss(),
      tanstackStart(),
      react(),
      ...linguiPlugins(),
      process.env["NODE_ENV"] === "production" ? nitro() : undefined,
      imagetools({
        defaultDirectives: (url: URL) => {
          if (url.searchParams.get("as") === "srcset") {
            return new URLSearchParams({
              width: "640;750;828;1080;1200;1920;2048;3840;4096",
              format: "webp",
              ...Object.fromEntries(url.searchParams.entries()),
            });
          }
          return new URLSearchParams();
        },
      }),
    ]) ?? [],
  nitro: {
    preset: process.env["NITRO_PRESET"] ?? "node-server",
    plugins: ["./src/server/boot.nitro.ts"],
    traceDeps: [
      "@earendil-works/gondolin",
      "@earendil-works/pi-ai*",
      "@earendil-works/pi-env*",
      "@earendil-works/chord*",
      "@earendil-works/pi-durable*",
      "drizzle-orm*",
      "pino*",
      "zod*",
      "typebox*",
      "neverthrow*",
      "pg*",
      "quickjs-wasi*",
    ],
  },
  resolve: { tsconfigPaths: true },
});
