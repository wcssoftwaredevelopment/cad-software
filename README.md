# Wincad-Software (WCS CAD)

Windows desktop apparel pattern CAD: **.NET 8 WPF** + **WebView2** + vanilla JavaScript/SVG.

## Quick start (development)

```powershell
cd src\WinCadSolution.App
# Copy wwwroot\supabase-config.template.js → wwwroot\supabase-config.js and configure Supabase
dotnet run
```

## Build exe & installer

See [docs/BUILD_EXE_AND_INSTALLER.md](docs/BUILD_EXE_AND_INSTALLER.md).

```powershell
.\scripts\build-installer.ps1
```

## Security / release

See [docs/RELEASE_SECURITY.md](docs/RELEASE_SECURITY.md).