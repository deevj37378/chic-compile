// Lets `node --test` load the app's TypeScript the way Next.js does: "@/x" and extensionless imports.
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");

export async function resolve(spec, ctx, next) {
  // "server-only" only matters to the Next.js bundler
  if (spec === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
  let s = spec;
  if (s.startsWith("@/")) s = pathToFileURL(path.join(SRC, s.slice(2))).href;
  if ((s.startsWith(".") || s.startsWith("file:")) && !/\.[cm]?[jt]sx?$/.test(s)) {
    const base = s.startsWith("file:") ? fileURLToPath(s) : path.resolve(path.dirname(fileURLToPath(ctx.parentURL)), s);
    for (const ext of [".ts", ".tsx", "/index.ts"]) if (existsSync(base + ext)) return next(pathToFileURL(base + ext).href, ctx);
  }
  return next(s, ctx);
}
