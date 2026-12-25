import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const outDir = path.join(root, "public", "vendor");
fs.mkdirSync(outDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(root, "src", "motion-entry.js")],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2020"],
  outfile: path.join(outDir, "motion.js"),
});

await esbuild.build({
  entryPoints: [path.join(root, "src", "hero3d-entry.js")],
  bundle: true,
  minify: true,
  format: "iife",
  target: ["es2020"],
  outfile: path.join(outDir, "hero3d.js"),
});

for (const f of ["motion.js", "hero3d.js"]) {
  const st = fs.statSync(path.join(outDir, f));
  console.log(`built public/vendor/${f} (${(st.size / 1024).toFixed(1)} KB)`);
}
