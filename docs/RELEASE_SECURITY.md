# WCS CAD — Release & Security Guide

This document matches the **implemented** production pipeline in this repository. Desktop clients are never fully secret; the goal is a **professional release** that blocks casual source access and avoids shipping development artifacts.

---

## 1. Security audit (as of implementation)

### What was exposed before

| Area | Risk | Notes |
|------|------|--------|
| **Debug `wwwroot`** | High | Full `draft-app.js` (~13k lines) copied beside the `.exe`. |
| **Release publish folder** | Medium | Older publishes sometimes contained loose `wwwroot\`. |
| **Embedded UI cache** | Medium | `%LocalAppData%\WinCadSolution\ui-cache` extracts embedded HTML/JS (still true; now ships `wcs-app.js`, not `draft-app.js`). |
| **WebView2 DevTools** | Medium | Enabled in Debug only; **disabled in Release**. |
| **Navigation** | Medium | Any URL could load in the webview; **Release blocks** non-`draft.local` navigation. |
| **Localhost :8765** | Low–Medium | Served any GET; now **only** `GET /email-confirmed.html`. |
| **C# ↔ JS bridge** | Low | Fixed message `type` whitelist; oversized `.wcs` save rejected (64 MB). |
| **`supabase-config.js` in repo** | Process | Real project URL/anon key in source control → use **template + local file** (see `.gitignore`). |
| **Supabase RPCs** | Depends on RLS | `approve_user`, `redeem_invite_code`, etc. must be enforced server-side (not in this repo). |
| **`.wcs` files** | Low | Plain JSON (`wcsVersion`, `shapes`, grading data)—user pattern IP, not app source. No encryption (backward compatible). |

### What is safe to ship (Release publish)

- `WinCadSolution.exe`
- `WinCadSolution.dll` (and framework-dependent deps if not self-contained)
- WebView2 loader/native runtime **dependencies** from NuGet (not your C# source)
- **No** loose `wwwroot\` folder
- **No** `draft-app.js`, **no** PDB/XML (stripped by publish target / script)
- Embedded resources: minified CSS/HTML, `js/wcs-app.js` (terser + obfuscator)

### What must never ship

- `.cs`, `.xaml`, `.csproj`, `.sln`, `.git`
- `scripts\`, `docs\` (optional: ship user manual only)
- `draft-app.js`, source maps, `README.md` inside wwwroot, `.tool-icons.stamp`
- PDB files, `Microsoft.Web.WebView2*.xml`
- Playwright tests, `node_modules`
- **Supabase `service_role` key** (must never exist in the app)

---

## 2. Recommended release architecture

```mermaid
flowchart TB
  subgraph dev [Development]
    DRAFT[draft-app.js source]
    WWW[wwwroot + supabase-config.js local]
  end

  subgraph pipeline [Release pipeline]
    ICONS[generate-tool-icons.mjs]
    FE[build-frontend-release.mjs]
    STAGE[obj/.../wwwroot-release]
    DOTNET[dotnet publish Release win-x64]
    STRIP[Strip PDB/XML/loose wwwroot]
    OBF_NET[Optional .NET obfuscator]
    ISCC[Inno Setup installer]
  end

  subgraph runtime [Customer machine]
    EXE[WinCadSolution.exe]
    EMB[Embedded wwwroot in DLL]
    CACHE[LocalAppData ui-cache]
    WV[WebView2 draft.local]
  end

  DRAFT --> ICONS --> FE
  WWW --> FE
  FE --> STAGE
  STAGE --> DOTNET
  DOTNET --> STRIP --> OBF_NET --> ISCC --> EXE
  EXE --> EMB
  EMB --> CACHE --> WV
```

### Future CAD engine (not implemented — migration path)

Keep **UI in JS/SVG**; move **high-value math** into a .NET class library over time:

| JS area (draft-app.js) | Suggested C# home | Bridge |
|------------------------|-------------------|--------|
| Bezier / arc-length, notch `t` | `WcsCad.Engine.Geometry` | `postMessage` → compute → JSON |
| Graded point transforms | `WcsCad.Engine.Grading` | batch per shape/size |
| Marker nesting / auto-arrange | `WcsCad.Engine.Marker` | async jobs |
| DXF/HPGL writers | `WcsCad.Engine.Export` | blob or file path from host |

Start with **DXF/HPGL** or **arc-length sampling** as a pilot DLL; obfuscated JS remains the fallback until migrated.

---

## 3. Files changed (implementation)

| File | Why |
|------|-----|
| `package.json` | Frontend release devDependencies (terser, obfuscator, clean-css, html-minifier). |
| `scripts/build-frontend-release.mjs` | Production wwwroot staging. |
| `WinCadSolution.App.csproj` | Release-only embed root, `BuildFrontendRelease` target, strip publish artifacts. |
| `Properties/PublishProfiles/win-x64-release.pubxml` | `win-x64`, R2R, no PDB, no single-file. |
| `scripts/publish-release.ps1` | One-command customer publish. |
| `installer/WcsCadSetup.iss` | Inno Setup 6 installer template. |
| `MainWindow.xaml.cs` | DevTools off, navigation lock, bridge hardening, save size limit. |
| `LocalAuthCallbackServer.cs` | Route/method allowlist. |
| `supabase-config.template.js` | Documented client config without committing secrets. |
| `.gitignore` | Ignore `supabase-config.js`, build outputs, `wwwroot-release`. |
| `docs/RELEASE_SECURITY.md` | This guide. |

---

## 4. Production build commands

**Prerequisites:** Node.js 18+, .NET 8 SDK, WebView2 Runtime on target PCs, `supabase-config.js` present for embed (from template).

```powershell
cd C:\Users\dell\OneDrive\Desktop\WCS\WinCadSolution

# One-shot (recommended)
.\scripts\publish-release.ps1
```

**Manual steps:**

```powershell
cd WinCadSolution
npm install
npm run build:frontend -- --out "src\WinCadSolution.App\obj\Release\net8.0-windows\wwwroot-release"

dotnet publish src\WinCadSolution.App\WinCadSolution.App.csproj `
  -c Release `
  -p:PublishProfile=win-x64-release
```

**Faster Release build (minify only, no obfuscation — for QA):**

```powershell
$env:WCS_SKIP_OBFUSCATION = "1"
dotnet build src\WinCadSolution.App\WinCadSolution.App.csproj -c Release
```

---

## 5. `.csproj` behavior (summary)

- **Debug:** `wwwroot\**` copied to output (readable `draft-app.js`).
- **Release:** `npm run build:frontend` → `obj\...\wwwroot-release`, embedded as `wwwroot/...` resources; **no** loose wwwroot on publish.
- **Release:** `DebugType=none`, fails build if `draft-app.js` appears in staging.

---

## 6. JavaScript protection

**Toolchain:** [Terser](https://terser.org/) then [javascript-obfuscator](https://github.com/javascript-obfuscator/javascript-obfuscator) (conservative settings in `build-frontend-release.mjs`).

**Output name:** `wcs-app.js` (development keeps `draft-app.js`).

**Tuning:** Edit obfuscator options in `scripts/build-frontend-release.mjs`. Aggressive options can hurt performance on a 13k-line CAD bundle.

**Honest limit:** Cached files under `%LocalAppData%\WinCadSolution\ui-cache` can still be copied and deobfuscated with effort.

---

## 7. .NET protection

**Built-in (configured):** Release without PDB, ReadyToRun publish, no documentation XML in publish folder.

**Trimming / single-file:** **Not enabled.** WPF + WebView2 native dependencies are a poor fit for aggressive trimming or one-file publish. Framework-dependent `win-x64` publish is the default (requires [.NET 8 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/8.0) on the machine).

**Optional obfuscators (post-`dotnet publish`, before installer):**

| Tool | Fit | Pipeline step |
|------|-----|----------------|
| **[Obfuscar](https://github.com/obfuscar/obfuscar)** | Open source, MSBuild-friendly | NuGet + target on `WinCadSolution.dll` |
| **Eazfuscator.NET** | Commercial, strong | GUI/CLI after publish |
| **.NET Reactor** | Commercial | Post-publish |
| **Dotfuscator** | Visual Studio enterprise option | Post-publish |

**Suggested Obfuscar scope:** `WinCadSolution.dll` only (not WPF framework assemblies). Exclude `MainWindow` XAML-generated types if reflection breaks WebView2 host—test after obfuscation.

**Not perfect:** `ildasm` / dnSpy can still analyze obfuscated IL with enough time.

---

## 8. Release folder layout (customer)

After `publish-release.ps1`, expect **`publish\win-x64-release\`**:

```
WinCadSolution.exe
WinCadSolution.dll
WinCadSolution.deps.json
WinCadSolution.runtimeconfig.json
Microsoft.Web.WebView2.*.dll  (managed + native runtime pieces)
... other framework-dependent dependencies ...
```

**Must NOT appear:** `wwwroot\`, `draft-app.js`, `*.pdb`, `*.xml`, `obj\`, `scripts\`.

UI lives **inside** `WinCadSolution.dll` as embedded resources; first run extracts to `%LocalAppData%\WinCadSolution\ui-cache`.

---

## 9. Installer

1. Install [Inno Setup 6](https://jrsoftware.org/isinfo.php).
2. Run `scripts\publish-release.ps1`.
3. Edit `#define MyAppVersion` in `installer\WcsCadSetup.iss` if needed.
4. Compile `installer\WcsCadSetup.iss` → `publish\installer\WcsCadSetup-*.exe`.

Installs to `C:\Program Files\WCS CAD\`, Start Menu shortcut, optional desktop icon, uninstaller removes `ui-cache`.

**Code signing (recommended):** Sign `WinCadSolution.exe` and the installer with an Authenticode cert (EV preferred for SmartScreen). Example:

```powershell
signtool sign /fd SHA256 /a /tr http://timestamp.digicert.com /td SHA256 publish\win-x64-release\WinCadSolution.exe
```

---

## 10. Pre-ship checklist

- [ ] Built with **Release** (not Debug).
- [ ] Verified **no** `wwwroot` next to published `.exe`.
- [ ] Grep publish folder: no `draft-app.js`, no `.pdb`, no `.map`.
- [ ] Open app: F12/DevTools **disabled** (Release).
- [ ] `%LocalAppData%\...\ui-cache\js\` contains **`wcs-app.js`**, not `draft-app.js`.
- [ ] Supabase: only **anon/publishable** key in embedded config; RLS tested for `profiles`, invite codes, admin RPCs.
- [ ] No `service_role` in repo, config, or strings in DLL (use `findstr` / strings tool).
- [ ] Email confirm: `http://127.0.0.1:8765/email-confirmed.html` works; other paths return 404.
- [ ] Save/open `.wcs`, DXF/PDF export smoke test on Release build.
- [ ] Sign EXE + installer if distributing publicly.
- [ ] Version bump in `.csproj` and `WcsCadSetup.iss`.

---

## Supabase, `.wcs`, licensing, updates

- **Anon key in client** is normal; security = **RLS + edge functions**, not hiding the anon key.
- **Admin** `approve_user` / `reject_user` must verify `is_admin` in SQL, not trust the client.
- **`.wcs`:** JSON project files; optional future: compress (`gzip`) + `wcsVersion` 2 with integrity hash—discuss before breaking v1.
- **Licensing (future):** validate license via HTTPS API from **C#** on startup (cached signed token + periodic online check); do not rely on JS-only checks.
- **Updates:** HTTPS download + **Authenticode** or hash check from your server; avoid unsigned auto-updaters.

---

## Honest summary

| Goal | Achievable? |
|------|-------------|
| Casual reading of CAD source | **Much harder** (no `draft-app.js`, obfuscated bundle, embedded UI). |
| Determined reverse engineer | **Still possible** (UI cache, JS deobfuscation, .NET IL). |
| Hiding Supabase anon key | **Not required**; protect data with RLS. |
| Hiding service_role | **Must never ship** in the client. |
| Ultimate algorithm protection | **Move core CAD to native/C#** over time + optional IL obfuscation. |