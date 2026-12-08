/**
 * Production wwwroot for Release builds: copy assets, drop dev-only files,
 * minify CSS/HTML, minify + obfuscate draft-app.js → js/wcs-app.js (no readable source).
 */
import { readFileSync, writeFileSync, mkdirSync, cpSync, rmSync, existsSync, readdirSync, statSync } from "fs";
import { dirname, join, relative, extname } from "path";
import { fileURLToPath } from "url";
import { minify as minifyJs } from "terser";
import JavaScriptObfuscator from "javascript-obfuscator";
import CleanCSS from "clean-css";
import { minify as minifyHtml } from "html-minifier-terser";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const SRC_WWW = join(ROOT, "src", "WinCadSolution.App", "wwwroot");
const DRAFT_JS = join(SRC_WWW, "js", "draft-app.js");
const CLIPPER_JS = join(SRC_WWW, "js", "clipper.js");

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const OUT_DIR =
  outIdx >= 0 && args[outIdx + 1]
    ? args[outIdx + 1]
    : join(ROOT, "src", "WinCadSolution.App", "obj", "Release", "net8.0-windows", "wwwroot-release");

// Obfuscation has broken theme locals (ui/wcsUi) in WebView2 — minify only for stable Release builds.
const SKIP_OBF =
  process.env.WCS_ENABLE_OBFUSCATION === "1"
    ? false
    : process.env.WCS_SKIP_OBFUSCATION === "1" || args.includes("--skip-obfuscate") || true;

const EXCLUDE_NAMES = new Set(["README.md", ".tool-icons.stamp", "draft-app.js"]);
const EXCLUDE_EXT = new Set([".map"]);

function shouldSkip(relPath) {
  const base = relPath.split(/[/\\]/).pop() || "";
  if (EXCLUDE_NAMES.has(base)) return true;
  if (EXCLUDE_EXT.has(extname(relPath))) return true;
  return false;
}

function copyWwwRecursive(src, dest, rel = "") {
  for (const name of readdirSync(src)) {
    const srcPath = join(src, name);
    const relPath = rel ? `${rel}/${name}` : name;
    if (shouldSkip(relPath)) continue;
    const st = statSync(srcPath);
    const destPath = join(dest, name);
    if (st.isDirectory()) {
      mkdirSync(destPath, { recursive: true });
      copyWwwRecursive(srcPath, destPath, relPath);
    } else {
      mkdirSync(dirname(destPath), { recursive: true });
      cpSync(srcPath, destPath);
    }
  }
}

function patchIndexHtml(html) {
  let h = html;
  h = h.replace(/js\/draft-app\.js(\?[^"']*)?/g, "js/wcs-app.js");
  h = h.replace(/css\/app\.css(\?[^"']*)?/g, "css/app.css");
  // Clipper is bundled inside wcs-app.js for Release (offset/merge must not depend on a second script load).
  h = h.replace(
    /<script src="js\/clipper\.js"><\/script>\s*/i,
    ""
  );
  return h;
}

async function buildCadBundle(sourceCode) {
  const terserOut = await minifyJs(sourceCode, {
    compress: { drop_console: false, passes: 2 },
    mangle: {
      safari10: true,
      // Never emit a top-level helper named `ui` (was confused with theme locals / broke WebView2).
      reserved: ["wcsUi", "uiColors", "ClipperLib", "ui"],
    },
    format: { comments: false },
  });
  if (!terserOut.code) throw new Error("Terser failed on draft-app.js");
  if (SKIP_OBF) return terserOut.code;

  const obf = JavaScriptObfuscator.obfuscate(terserOut.code, {
    compact: true,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    debugProtection: false,
    disableConsoleOutput: false,
    identifierNamesGenerator: "hexadecimal",
    numbersToExpressions: false,
    renameGlobals: false,
    reservedNames: ["^ClipperLib$", "^uiColors$", "^wcsUi$", "^svgTheme$", "^buildMarkerLayoutSvgContent$"],
    reservedStrings: ["ClipperLib", "ClipperOffset", "PolyType", "JoinType", "EndType", "ClipType"],
    selfDefending: false,
    simplify: true,
    splitStrings: false,
    stringArray: true,
    stringArrayCallsTransform: false,
    stringArrayEncoding: ["base64"],
    stringArrayIndexShift: true,
    stringArrayRotate: true,
    stringArrayShuffle: true,
    stringArrayThreshold: 0.35,
    transformObjectKeys: false,
    unicodeEscapeSequence: false,
  });
  return obf.getObfuscatedCode();
}

async function main() {
  if (!existsSync(DRAFT_JS)) {
    console.error("Missing source:", DRAFT_JS);
    process.exit(1);
  }
  if (existsSync(OUT_DIR)) rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });

  copyWwwRecursive(SRC_WWW, OUT_DIR);

  if (!existsSync(CLIPPER_JS)) {
    console.error("Missing Clipper library:", CLIPPER_JS);
    process.exit(1);
  }
  const clipperSource = readFileSync(CLIPPER_JS, "utf8");
  const draftSource = readFileSync(DRAFT_JS, "utf8");
  const combinedSource = `${clipperSource}\n;\n${draftSource}`;
  console.log("Minifying + obfuscating CAD bundle (includes clipper.js)…", SKIP_OBF ? "(obfuscation skipped)" : "");
  const bundle = await buildCadBundle(combinedSource);
  const outJs = join(OUT_DIR, "js", "wcs-app.js");
  mkdirSync(dirname(outJs), { recursive: true });
  writeFileSync(outJs, bundle, "utf8");
  console.log("Wrote", relative(ROOT, outJs), `(${Math.round(bundle.length / 1024)} KiB)`);
  const looseClipper = join(OUT_DIR, "js", "clipper.js");
  if (existsSync(looseClipper)) rmSync(looseClipper, { force: true });

  const cssPath = join(OUT_DIR, "css", "app.css");
  if (existsSync(cssPath)) {
    const cssIn = readFileSync(cssPath, "utf8");
    const minCss = new CleanCSS({ level: 2 }).minify(cssIn);
    if (minCss.errors?.length) {
      console.warn("CSS minify warnings:", minCss.errors);
    }
    writeFileSync(cssPath, minCss.styles, "utf8");
  }

  const indexPath = join(OUT_DIR, "index.html");
  if (existsSync(indexPath)) {
    let html = readFileSync(indexPath, "utf8");
    html = patchIndexHtml(html);
    const minHtml = await minifyHtml(html, {
      collapseWhitespace: true,
      removeComments: true,
      minifyCSS: false,
      minifyJS: false,
    });
    writeFileSync(indexPath, minHtml, "utf8");
  }

  const emailPath = join(OUT_DIR, "email-confirmed.html");
  if (existsSync(emailPath)) {
    const raw = readFileSync(emailPath, "utf8");
    const minHtml = await minifyHtml(raw, { collapseWhitespace: true, removeComments: true });
    writeFileSync(emailPath, minHtml, "utf8");
  }

  const required = [
    "index.html",
    "email-confirmed.html",
    "css/app.css",
    "js/wcs-app.js",
    "lib/jspdf.umd.min.js",
    "supabase-config.js",
  ];
  for (const rel of required) {
    if (!existsSync(join(OUT_DIR, rel))) {
      console.error("Missing required release asset:", rel);
      process.exit(1);
    }
  }

  const indexHtml = readFileSync(join(OUT_DIR, "index.html"), "utf8");
  const localRefs = [];
  for (const m of indexHtml.matchAll(/\b(?:src|href)=["'](?!https?:|\/\/)([^"']+)["']/gi)) {
    localRefs.push(m[1].split("?")[0].replace(/^\//, ""));
  }
  const missingRefs = localRefs.filter((rel) => !existsSync(join(OUT_DIR, rel)));
  if (missingRefs.length) {
    console.error("index.html references missing files:", [...new Set(missingRefs)].join(", "));
    process.exit(1);
  }

  const imageCount = readdirSync(join(OUT_DIR, "images")).filter((n) => n.endsWith(".svg")).length;
  console.log(`Verified ${required.length} core assets, ${imageCount} tool icons, ${localRefs.length} index references.`);
  console.log("Production wwwroot:", OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});