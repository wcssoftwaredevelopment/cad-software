# How the WCS CAD `.exe` and installer are built

This notes the **actual** steps used in this project to produce `WinCadSolution.exe` and the Windows installer.

---

## What you get

| Output | Location | Purpose |
|--------|----------|---------|
| **Release app (folder)** | `publish\win-x64-release\` | Portable run or feed into the installer |
| **Main executable** | `publish\win-x64-release\WinCadSolution.exe` | Customer runs this (with the other DLLs in the same folder) |
| **Installer** | `publish\installer\WcsCadSetup-1.0.0-win-x64.exe` | Setup wizard → `C:\Program Files\WCS CAD\` |
| **ZIP fallback** | `publish\installer\WcsCad-1.0.0-win-x64.zip` | Created if Inno Setup is missing |

**Do not use** `publish\win-x64-single\` — that old single-file build can show WebView2 **File not found**.

---

## Prerequisites (build machine)

1. **.NET 8 SDK** — [download](https://dotnet.microsoft.com/download/dotnet/8.0)
2. **Node.js 18+** — for minify/obfuscate of `draft-app.js`
3. **Inno Setup 6** (optional, for `Setup.exe`):
   ```powershell
   winget install JRSoftware.InnoSetup
   ```
   Winget often installs ISCC to:
   `%LocalAppData%\Programs\Inno Setup 6\ISCC.exe`

4. **`supabase-config.js`** — copy from `wwwroot\supabase-config.template.js` and fill in URL/anon key before a Release build (embedded in the app).

---

## One command (recommended)

From the repo:

```powershell
cd C:\Users\dell\OneDrive\Desktop\WCS\WinCadSolution
.\scripts\build-installer.ps1
```

This script:

1. Runs `scripts\publish-release.ps1`
2. Builds **Release** with profile `win-x64-release`
3. Compiles `installer\WcsCadSetup.iss` with Inno Setup (if `ISCC.exe` is found)
4. Otherwise creates ZIP + `publish\installer\Install-WcsCad.ps1`

---

## What happens inside (pipeline)

```text
draft-app.js (development source, stays in wwwroot/)
        ↓
npm run build:frontend  (terser + javascript-obfuscator)
        ↓
obj\Release\net8.0-windows\wwwroot-release\
        (wcs-app.js, minified CSS/HTML — no draft-app.js)
        ↓
dotnet publish -c Release -p:PublishProfile=win-x64-release
        ↓
publish\win-x64-release\
        WinCadSolution.exe + DLLs + runtimes\
        (UI embedded in WinCadSolution.dll — no loose wwwroot)
        ↓
Inno Setup → WcsCadSetup-1.0.0-win-x64.exe
```

### MSBuild (Release)

- Target **`BuildFrontendRelease`** in `WinCadSolution.App.csproj` runs before compile (Release only).
- Target **`EmbedReleaseWwwRoot`** runs **after** frontend staging and embeds the full `wwwroot-release` tree (including `js/clipper.js` for merge/offset). Do not rely on evaluation-time globs alone.
- **Debug:** loose `wwwroot\` next to the exe with readable `draft-app.js` (e.g. `dotnet run`).
- **Release:** embed production files; at runtime WebView2 loads from `%LocalAppData%\WinCadSolution\ui-cache` (extracted from the DLL).

### Publish profile

File: `src\WinCadSolution.App\Properties\PublishProfiles\win-x64-release.pubxml`

- `Release`, `win-x64`
- **Self-contained** — bundles the **.NET 8 Desktop Runtime** so customers do not need to install .NET separately
- **Not** single-file (WebView2 + WPF work reliably as a folder)
- ReadyToRun enabled; no PDB in publish

---

## Manual commands (if you prefer)

```powershell
cd WinCadSolution

# First time only
npm install

# Production frontend staging (optional — Release build does this automatically)
npm run build:frontend -- --out "src\WinCadSolution.App\obj\Release\net8.0-windows\wwwroot-release"

# Publish exe folder
dotnet publish src\WinCadSolution.App\WinCadSolution.App.csproj `
  -c Release `
  -p:PublishProfile=win-x64-release

# Installer only (after publish)
& "$env:LocalAppData\Programs\Inno Setup 6\ISCC.exe" installer\WcsCadSetup.iss
```

**Faster Release build (minify only, skip JS obfuscation):**

```powershell
$env:WCS_SKIP_OBFUSCATION = "1"
dotnet publish src\WinCadSolution.App\WinCadSolution.App.csproj -c Release -p:PublishProfile=win-x64-release
```

---

## Development vs shipping

| Mode | Command | JS |
|------|---------|-----|
| **Development** | `dotnet run --project src\WinCadSolution.App\WinCadSolution.App.csproj` | Readable `wwwroot\js\draft-app.js` |
| **Shipping** | `.\scripts\build-installer.ps1` | Obfuscated `wcs-app.js` inside the DLL |

---

## Customer PC requirements

- **Windows 10 / 11 (x64)** (.NET 8 Desktop Runtime is bundled in the installer)
- **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 11 and updated Windows 10 PCs)

---

## Install without Setup.exe (admin PowerShell)

```powershell
cd publish\installer
.\Install-WcsCad.ps1
```

Installs to `C:\Program Files\WCS CAD\` and adds a Start Menu shortcut.

---

## Related docs

- **`docs\RELEASE_SECURITY.md`** — security audit, what not to ship, obfuscation, checklist

---

## Version bump

Before a customer release, update:

1. `<Version>` in `src\WinCadSolution.App\WinCadSolution.App.csproj`
2. `#define MyAppVersion` in `installer\WcsCadSetup.iss`
3. Re-run `.\scripts\build-installer.ps1`