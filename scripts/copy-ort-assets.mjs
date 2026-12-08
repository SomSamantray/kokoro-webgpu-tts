import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const distDir = resolve(process.cwd(), "node_modules/onnxruntime-web/dist");
const outDir = resolve(process.cwd(), "public/ort");

// onnxruntime-web/webgpu (ort.webgpu.bundle.min.mjs) exclusively loads the
// asyncify SIMD threaded runtime; keep public/ort lean for fast deploys.
const FILES = [
  "ort-wasm-simd-threaded.asyncify.mjs",
  "ort-wasm-simd-threaded.asyncify.wasm",
];

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const file of FILES) {
  const src = resolve(distDir, file);
  if (!existsSync(src)) {
    throw new Error(`Missing onnxruntime-web runtime file: ${src}`);
  }
  copyFileSync(src, resolve(outDir, file));
}
console.log(`Copied ${FILES.length} ONNX Runtime Web assets into public/ort/`);
