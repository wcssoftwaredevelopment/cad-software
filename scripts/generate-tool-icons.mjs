/**
 * Build-time: navy thin-line SVG icons for ribbon/sidebar from draft-app.js TOOLS + RIBBON_ACTS.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync, existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const DRAFT_JS = join(ROOT, "src", "WinCadSolution.App", "wwwroot", "js", "draft-app.js");
const OUT_DIR = join(ROOT, "src", "WinCadSolution.App", "wwwroot", "images");
const CSS_PATH = join(ROOT, "src", "WinCadSolution.App", "wwwroot", "css", "app.css");
const STAMP_PATH = join(OUT_DIR, ".tool-icons.stamp");

const RETRYABLE = new Set(["UNKNOWN", "EBUSY", "EPERM", "EACCES"]);

function sleepMs(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    /* spin */
  }
}

/** Windows/cloud drives sometimes fail transient full-file reads on large wwwroot assets. */
function readTextWithRetry(path, attempts = 6) {
  let last;
  for (let i = 0; i < attempts; i++) {
    try {
      return readFileSync(path, "utf8");
    } catch (e) {
      last = e;
      if (!RETRYABLE.has(e.code) || i === attempts - 1) throw e;
      sleepMs(40 * (i + 1));
    }
  }
  throw last;
}

let draftJsText = null;

function getDraftJs() {
  if (draftJsText !== null) return draftJsText;
  if (!existsSync(DRAFT_JS)) {
    throw new Error(`Missing ${DRAFT_JS} (required for tool icon generation)`);
  }
  draftJsText = readTextWithRetry(DRAFT_JS);
  return draftJsText;
}

function readCssVar(name, fallback) {
  try {
    const css = readTextWithRetry(CSS_PATH);
    const m = css.match(new RegExp(`${name}:\\s*([^;]+)`));
    if (m) return m[1].trim();
  } catch {
    /* ignore */
  }
  return fallback;
}

const ACCENT = readCssVar("--ribbon-icon", "#1c2b4d");
const STROKE_W = readCssVar("--ribbon-icon-stroke", "1.15");

function extractLiteral(name, openCh) {
  const js = getDraftJs();
  const needle = `const ${name} = `;
  const start = js.indexOf(needle);
  if (start < 0) throw new Error(`Could not find ${name} in draft-app.js`);
  let i = start + needle.length;
  if (js[i] !== openCh) throw new Error(`${name} does not start with ${openCh}`);
  const closeCh = openCh === "[" ? "]" : "}";
  let depth = 0;
  let inStr = false;
  let strQuote = "";
  let escape = false;
  for (; i < js.length; i++) {
    const ch = js[i];
    if (inStr) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === strQuote) inStr = false;
      continue;
    }
    if (ch === "'" || ch === '"') {
      inStr = true;
      strQuote = ch;
      continue;
    }
    if (ch === openCh) depth++;
    if (ch === closeCh) {
      depth--;
      if (depth === 0) {
        const literal = js.slice(start + needle.length, i + 1);
        const wrap = openCh === "{" ? `(${literal})` : literal;
        // eslint-disable-next-line no-eval
        return eval(wrap);
      }
    }
  }
  throw new Error(`Unterminated ${name} literal`);
}

function extractArray(name) {
  return extractLiteral(name, "[");
}

function extractObject(name) {
  return extractLiteral(name, "{");
}

function normalizeInner(inner) {
  return inner
    .replace(/fill="currentColor"/g, `fill="${ACCENT}"`)
    .replace(/stroke="currentColor"/g, `stroke="${ACCENT}"`);
}

function wrapSvg(inner) {
  const body = normalizeInner(inner);
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 22" fill="none" ` +
    `stroke="${ACCENT}" stroke-width="${STROKE_W}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">\n` +
    `  ${body}\n` +
    `</svg>\n`
  );
}

function main() {
  mkdirSync(OUT_DIR, { recursive: true });
  getDraftJs();
  const tools = extractArray("TOOLS");
  const acts = extractObject("RIBBON_ACTS");
  let wrote = 0;

  const entries = [];
  for (const t of tools) {
    if (t.icon) entries.push({ file: t.img || `${t.id}.svg`, icon: t.icon });
  }
  for (const [act, a] of Object.entries(acts)) {
    if (a.icon) entries.push({ file: a.img || `${act}.svg`, icon: a.icon });
  }

  const seen = new Set();
  for (const { file, icon } of entries) {
    if (seen.has(file)) continue;
    seen.add(file);
    const out = join(OUT_DIR, file);
    writeFileSync(out, wrapSvg(icon), "utf8");
    wrote++;
  }
  const handDir = join(ROOT, "scripts", "handcrafted-icons");
  let hand = 0;
  if (existsSync(handDir)) {
    for (const name of readdirSync(handDir)) {
      if (!name.endsWith(".svg")) continue;
      copyFileSync(join(handDir, name), join(OUT_DIR, name));
      hand++;
    }
  }
  writeFileSync(STAMP_PATH, `${new Date().toISOString()}\n`, "utf8");
  console.log(
    `generate-tool-icons: wrote ${wrote} (${ACCENT}, stroke ${STROKE_W}), handcrafted ${hand} -> ${OUT_DIR}`,
  );
}

main();
