# Wincad-Software (WCS CAD)

Windows desktop apparel pattern CAD: **.NET 8 WPF** + **WebView2** + JavaScript/SVG canvas.

The **Release `.exe` ships the same CAD feature set** as development (`draft-app.js` → minified/obfuscated `wcs-app.js` embedded in `WinCadSolution.dll`). Nothing is stripped from the bundle except dev-only files (`draft-app.js`, stamps, maps).

## Features in the shipped app

| Area | Included in Release |
|------|---------------------|
| **Auth** | Sign-in, register, admin approval, invite codes (Supabase) |
| **Workspace** | Home hub, recent files, `.wcs` open/save, undo/redo |
| **Draw** | Rectangle, line, curve, arc, circle, ellipse, polygon, closed piece, draw tool, spline, image trace |
| **Apparel** | Seam allowance, notch, **dart** (add + transfer), button points, cut lines, fillet |
| **Modify** | Move, transform, flip, align, distribute, duplicate, array, offset, split, slash, fold/fold unfold, merge combine/weld, mirror, blend, delete, trace |
| **Grading** | Multi-size grading, grade points, apply grade |
| **Production** | PDF (scale + tiled A4), HPGL/PLT, DXF export |
| **Marker** | Marker layout tool (auto-arrange and related entries show **Coming soon** until implemented) |
| **View** | Pan, zoom, guides, rulers, units cm/in, snap, settings |

Ribbon items marked **Coming soon** are visible but disabled (same in dev and Release); they are placeholders, not missing from the build.

## Quick start (development)

```powershell
cd src\WinCadSolution.App
# Copy wwwroot\supabase-config.template.js → wwwroot\supabase-config.js and configure Supabase
dotnet run
```

Edits to `wwwroot\js\draft-app.js` load on the next run (Debug uses project `wwwroot`, not only `bin`).

## Build exe & installer (full app, all features)

**Before Release:**

1. Configure `src\WinCadSolution.App\wwwroot\supabase-config.js` (copied from `supabase-config.template.js`).
2. Install **.NET 8 SDK** and **Node.js 18+** (`npm install` once in this folder).

```powershell
cd C:\Users\dell\OneDrive\Desktop\WCS\WinCadSolution
.\scripts\build-installer.ps1
```

| Output | Path |
|--------|------|
| Portable app | `publish\win-x64-release\WinCadSolution.exe` |
| Installer | `publish\installer\WcsCadSetup-1.0.0-win-x64.exe` (if Inno Setup is installed) |

The build runs `npm run build:frontend`, which copies **all** `wwwroot` assets (CSS, icons, Clipper, jsPDF, Supabase config, auth pages), bundles **the entire** `draft-app.js` into `wcs-app.js`, embeds them in the DLL, and verifies that `index.html` references resolve.

**Do not use** `publish\win-x64-single\` — that layout breaks WebView2.

Details: [docs/BUILD_EXE_AND_INSTALLER.md](docs/BUILD_EXE_AND_INSTALLER.md)

Faster Release (minify only, skip obfuscation):

```powershell
$env:WCS_SKIP_OBFUSCATION = "1"
dotnet publish src\WinCadSolution.App\WinCadSolution.App.csproj -c Release -p:PublishProfile=win-x64-release
```

## Customer PC requirements

- **.NET 8 Desktop Runtime** (x64)
- **Microsoft Edge WebView2 Runtime** (common on Windows 11)
- Internet for Supabase auth and CDN fallback for jsPDF/Supabase client (optional offline for local drafting after sign-in)

## Security / release

See [docs/RELEASE_SECURITY.md](docs/RELEASE_SECURITY.md).