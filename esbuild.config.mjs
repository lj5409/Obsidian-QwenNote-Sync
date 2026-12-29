import esbuild from "esbuild";
import process from "node:process";

const prod = process.argv[2] === "production";

// The bundle targets both the Electron desktop app and the Capacitor mobile
// WebView. `platform: "browser"` with no Node builtins marked external makes
// any accidental static import of a Node module (fs, http, crypto, ...) fail
// the build instead of emitting a top-level require() that crashes on mobile.
// Desktop-only Node APIs are loaded lazily at runtime via window.require.
const context = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  platform: "browser",
  target: "es2022",
  format: "cjs",
  outfile: "main.js",
  sourcemap: prod ? false : "inline",
  minify: prod,
  treeShaking: true,
  logLevel: "info",
  external: ["obsidian"],
});

if (prod) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
