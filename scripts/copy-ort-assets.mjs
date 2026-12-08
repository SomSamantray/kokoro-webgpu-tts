import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const ortPkgPath = resolve(process.cwd(), "node_modules/onnxruntime-web/package.json");
const ortVersion = JSON.parse(readFileSync(ortPkgPath, "utf8")).version;
const distDir = resolve(process.cwd(), "node_modules/onnxruntime-web/dist");
const baseOutDir = resolve(process.cwd(), "public/ort");
const outDir = resolve(baseOutDir, ortVersion);

// onnxruntime-web/webgpu (ort.webgpu.min.mjs) loads the asyncify SIMD threaded
// runtime; version the directory so immutable HTTP caching stays safe across upgrades.
const FILES = [
  "ort-wasm-simd-threaded.asyncify.mjs",
  "ort-wasm-simd-threaded.asyncify.wasm",
];

rmSync(baseOutDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const file of FILES) {
  const src = resolve(distDir, file);
  if (!existsSync(src)) {
    throw new Error(`Missing onnxruntime-web runtime file: ${src}`);
  }
  copyFileSync(src, resolve(outDir, file));
}
console.log(`Copied ${FILES.length} ONNX Runtime Web ${ortVersion} assets into public/ort/${ortVersion}/`);
