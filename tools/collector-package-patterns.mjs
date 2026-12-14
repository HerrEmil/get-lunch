/**
 * Derives the serverless `package.patterns` for the dataCollector Lambda.
 *
 * jsdom + pdfjs-dist are kept external to the esbuild bundle and resolved from
 * node_modules at runtime, so every jsdom transitive dependency must be shipped
 * in the Lambda package. This list used to be hand-maintained in serverless.yml
 * and silently rotted whenever dependabot bumped jsdom's dependency tree (a
 * missing dep makes `require('jsdom')` throw and every DOM parser fails).
 *
 * Instead we compute jsdom's dependency closure here at build time. build.mjs
 * writes the result to dist/collector-package-patterns.json, which serverless.yml
 * reads via `${file(...)}`. pdfjs-dist has no required deps (only the optional,
 * deliberately-unshipped @napi-rs/canvas), so it adds nothing to the closure.
 *
 * tesseract.js (OCR for the Kockum menu image, see kockum-parser.mjs) is
 * external for the same reason — it starts a worker thread from its own
 * source tree and loads a wasm core from node_modules — so its closure is
 * derived the same way, minus the packages it only needs in a browser or at
 * install time, and trimmed to the one wasm core the Lambda runtime loads.
 */

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

/**
 * Walk jsdom's required `dependencies` recursively and return the sorted set of
 * package names. Optional deps (e.g. @napi-rs/canvas) are not in `dependencies`,
 * so they're excluded automatically.
 *
 * Throws if a required package isn't found at top-level node_modules — a
 * non-hoisted or missing dep would otherwise silently produce a broken Lambda,
 * so we surface it loudly at build time.
 */
export function jsdomClosure(nodeModulesDir) {
  return dependencyClosure(nodeModulesDir, "jsdom");
}

/**
 * tesseract.js dependencies its Node build never loads:
 *  - opencollective-postinstall: install-time banner only
 *  - idb-keyval, zlibjs: required by the browser worker only (3.7 MB of zlibjs)
 *  - node-fetch: `global.fetch || require("node-fetch")` — Node 18+ has fetch,
 *    and the parser hands tesseract a local traineddata path and image bytes
 */
const TESSERACT_UNUSED_DEPS = [
  "opencollective-postinstall",
  "idb-keyval",
  "zlibjs",
  "node-fetch",
];

/** tesseract.js's runtime dependency closure (itself excluded), sorted. */
export function tesseractClosure(nodeModulesDir) {
  return dependencyClosure(
    nodeModulesDir,
    "tesseract.js",
    TESSERACT_UNUSED_DEPS,
  );
}

function dependencyClosure(nodeModulesDir, root, skip = []) {
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name) || skip.includes(name)) return;
    seen.add(name);
    const pj = path.join(nodeModulesDir, name, "package.json");
    if (!existsSync(pj)) {
      throw new Error(
        `Cannot derive Lambda package patterns: required package "${name}" ` +
          `not found at ${pj} (non-hoisted or missing install?)`,
      );
    }
    const deps = JSON.parse(readFileSync(pj, "utf8")).dependencies ?? {};
    Object.keys(deps).forEach(visit);
  };
  visit(root);
  seen.delete(root);
  return [...seen].sort();
}

/** Build the full ordered `package.patterns` array for the dataCollector function. */
export function computeCollectorPatterns(nodeModulesDir) {
  const jsdomDeps = jsdomClosure(nodeModulesDir).map(
    (p) => `node_modules/${p}/**`,
  );
  // Packages already shipped for jsdom keep their single include line.
  const tesseractDeps = tesseractClosure(nodeModulesDir)
    .map((p) => `node_modules/${p}/**`)
    .filter((p) => !jsdomDeps.includes(p));

  return [
    "!**",
    "dist/data-collector/**",
    "node_modules/jsdom/**",
    "node_modules/pdfjs-dist/legacy/build/pdf.mjs",
    "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs",
    "node_modules/pdfjs-dist/package.json",
    // jsdom transitive deps (auto-derived; resolved by Node at runtime)
    ...jsdomDeps,
    // tesseract.js: its Node sources, runtime deps (auto-derived) and the
    // Swedish traineddata the Kockum parser points it at. Only the small
    // `4.0.0_best_int` model ships (2.5 MB; `4.0.0` is 6.3 MB and read the
    // menu identically).
    "node_modules/tesseract.js/package.json",
    "node_modules/tesseract.js/src/**",
    ...tesseractDeps,
    "node_modules/@tesseract.js-data/swe/package.json",
    "node_modules/@tesseract.js-data/swe/4.0.0_best_int/**",
    // Excludes (last patterns win) — strip metadata, sourcemaps, type defs.
    // These must exist ONLY here. serverless.yml deliberately declares no
    // service-level `package.patterns`: serverless puts service patterns ahead
    // of the function's own and keeps the first occurrence of a duplicate, so
    // repeating any of these there hoists it in front of the includes above,
    // which then re-add the files it was meant to strip (that bug shipped
    // 1.23 MB of sourcemaps/READMEs/.ts and blocked the jsdom 30 bump).
    "!**/*.md",
    "!**/*.markdown",
    "!**/*.map",
    "!**/*.ts",
    "!**/*.d.ts",
    "!**/*.d.mts",
    "!**/*.flow",
    "!**/LICENSE",
    "!**/LICENSE.txt",
    "!**/LICENSE.md",
    "!**/CHANGELOG.md",
    "!**/CHANGELOG",
    "!**/test/**",
    "!**/tests/**",
    "!**/__tests__/**",
    "!**/types/**",
    "!**/.github/**",
    "!**/example/**",
    "!**/examples/**",
    "!**/docs/**",
    // pdfjs-dist heavy directories we don't use
    "!node_modules/pdfjs-dist/build/**",
    "!node_modules/pdfjs-dist/web/**",
    "!node_modules/pdfjs-dist/legacy/web/**",
    "!node_modules/pdfjs-dist/legacy/image_decoders/**",
    "!node_modules/pdfjs-dist/image_decoders/**",
    "!node_modules/pdfjs-dist/cmaps/**",
    "!node_modules/pdfjs-dist/standard_fonts/**",
    "!node_modules/pdfjs-dist/wasm/**",
    "!node_modules/pdfjs-dist/iccs/**",
    "!node_modules/pdfjs-dist/legacy/build/pdf.sandbox*",
    "!node_modules/pdfjs-dist/legacy/build/pdf.min.mjs",
    "!node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs",
    // tesseract.js-core ships six builds of the wasm core (44 MB), each as a
    // .js loader + .wasm pair and again as a single-file .wasm.js. On Node,
    // tesseract.js 7 loads the relaxed-SIMD build whenever wasm-feature-detect
    // reports support for it, which it does on Node 22 and so on the
    // nodejs24.x runtime — and always the full build, never the smaller
    // "-lstm" one, even for an LSTM-only worker: its Node getCore() is handed
    // a `lstmOnly` boolean and compares it against OEM numbers. Ship that one
    // pair (1.3 MB zipped). Any other engine or tesseract.js version would ask
    // for a build that is not in the package and the OCR tier would fail
    // loudly. Re-check with an unzipped package after bumping tesseract.js.
    "!node_modules/tesseract.js-core/tesseract-core*",
    "node_modules/tesseract.js-core/tesseract-core-relaxedsimd.js",
    "node_modules/tesseract.js-core/tesseract-core-relaxedsimd.wasm",
    // wasm-feature-detect: tesseract.js requires the CJS build
    "!node_modules/wasm-feature-detect/dist/esm/**",
    "!node_modules/wasm-feature-detect/dist/umd/**",
    // tldts ships ESM/UMD/CJS minified variants — keep CJS only
    "!node_modules/tldts/dist/index.esm*",
    "!node_modules/tldts/dist/index.umd*",
    "!node_modules/tldts/dist/es6/**",
  ];
}
