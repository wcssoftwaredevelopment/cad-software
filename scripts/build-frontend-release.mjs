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

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const OUT_DIR =
  outIdx >= 0 && args[outIdx + 1]
    ? args[outIdx + 1]
    : join(ROOT, "src", "WinCadSolution.App", "obj", "Release", "net8.0-windows", "wwwroot-release");

const SKIP_OBF = process.env.WCS_SKIP_OBFUSCATION === "1" || args.includes("--skip-obfuscate");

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
  return h;
}

async function buildCadBundle(sourceCode) {
  const terserOut = await minifyJs(sourceCode, {
    compress: { drop_console: false, passes: 2 },
    mangle: { safari10: true },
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

  const draftSource = readFileSync(DRAFT_JS, "utf8");
  console.log("Minifying + obfuscating CAD bundle…", SKIP_OBF ? "(obfuscation skipped)" : "");
  const bundle = await buildCadBundle(draftSource);
  const outJs = join(OUT_DIR, "js", "wcs-app.js");
  mkdirSync(dirname(outJs), { recursive: true });
  writeFileSync(outJs, bundle, "utf8");
  console.log("Wrote", relative(ROOT, outJs), `(${Math.round(bundle.length / 1024)} KiB)`);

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

  console.log("Production wwwroot:", OUT_DIR);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});