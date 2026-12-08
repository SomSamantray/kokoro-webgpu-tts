import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const ortVersion = JSON.parse(
  readFileSync(resolve(process.cwd(), "node_modules/onnxruntime-web/package.json"), "utf8")
).version as string;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __ORT_VERSION__: JSON.stringify(ortVersion),
  },
  resolve: {
    conditions: ["onnxruntime-web-use-extern-wasm"],
  },
  optimizeDeps: {
    exclude: ["onnxruntime-web"],
  },
  worker: {
    format: "es",
  },
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
