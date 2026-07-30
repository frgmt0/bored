/**
 * The board UI build — esbuild + the Tailwind CLI, deliberately no Vite.
 * The tracker's git worktrees are named "#N", and a "#" in the project path
 * breaks every tool that resolves modules through URLs (Vite, vitest). esbuild
 * and the Tailwind CLI resolve by filesystem path, so they build cleanly in a
 * "#12" directory where Vite cannot. Output lands in web/dist, which the
 * TrackerServer serves as the SPA shell + assets.
 */
import * as esbuild from "esbuild";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
// Resolve the Tailwind CLI's own bin so we can run it with node directly —
// `npx` is unreliable across sandboxed/mirrored checkouts (it may 127 or try
// to hit the network), and this pins us to the installed version.
const tailwindPkg = require.resolve("@tailwindcss/cli/package.json");
const tailwindBin = path.join(path.dirname(tailwindPkg), "dist", "index.mjs");
const dist = path.join(here, "dist");
const watch = process.argv.includes("--watch");
const dev = watch || process.argv.includes("--dev");

fs.mkdirSync(dist, { recursive: true });
fs.copyFileSync(path.join(here, "index.html"), path.join(dist, "index.html"));
fs.copyFileSync(path.join(here, "favicon.svg"), path.join(dist, "favicon.svg"));

// Self-hosted variable fonts (Geist + Geist Mono, latin only) — copied out of
// the @fontsource-variable packages so the board renders with its own
// typography offline. Referenced by @font-face in styles.css at /fonts/.
const fontsDir = path.join(dist, "fonts");
fs.mkdirSync(fontsDir, { recursive: true });
for (const [pkg, file] of [
  ["@fontsource-variable/geist", "geist-latin-wght-normal.woff2"],
  ["@fontsource-variable/geist-mono", "geist-mono-latin-wght-normal.woff2"],
]) {
  const src = path.join(path.dirname(require.resolve(`${pkg}/package.json`)), "files", file);
  fs.copyFileSync(src, path.join(fontsDir, file));
}

const tailwind = () =>
  execFileSync(
    process.execPath,
    [
      tailwindBin,
      "-i",
      path.join(here, "styles.css"),
      "-o",
      path.join(dist, "app.css"),
      ...(dev ? [] : ["--minify"]),
    ],
    { stdio: "inherit", cwd: here },
  );

const buildOptions = {
  entryPoints: [path.join(here, "src/main.tsx")],
  bundle: true,
  format: "esm",
  target: ["es2022"],
  outfile: path.join(dist, "app.js"),
  jsx: "automatic",
  minify: !dev,
  sourcemap: dev,
  define: { "process.env.NODE_ENV": JSON.stringify(dev ? "development" : "production") },
  logLevel: "info",
};

if (watch) {
  tailwind();
  const ctx = await esbuild.context(buildOptions);
  await ctx.watch();
  console.log("[web] esbuild watching — run the Tailwind CLI --watch separately for CSS");
} else {
  tailwind();
  await esbuild.build(buildOptions);
  console.log("[web] built → web/dist");
}
