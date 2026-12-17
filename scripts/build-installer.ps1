# Publish WCS CAD + produce installer (Inno Setup) or fallback Setup package.
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$PublishDir = Join-Path $Root "publish\win-x64-release"
$InstallerDir = Join-Path $Root "publish\installer"
$Iss = Join-Path $Root "installer\WcsCadSetup.iss"

& (Join-Path $Root "scripts\publish-release.ps1")

if (-not (Test-Path (Join-Path $PublishDir "WinCadSolution.exe"))) {
    throw "Publish failed: WinCadSolution.exe not found in $PublishDir"
}

New-Item -ItemType Directory -Force -Path $InstallerDir | Out-Null

$Iscc = @(
    "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
    "$env:ProgramFiles\Inno Setup 6\ISCC.exe",
    "$env:LocalAppData\Programs\Inno Setup 6\ISCC.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $Iscc) {
    $found = Get-ChildItem -Path $env:LocalAppData\Programs, ${env:ProgramFiles(x86)}, $env:ProgramFiles `
        -Filter "ISCC.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $Iscc = $found.FullName }
}

if ($Iscc) {
    Write-Host "Building installer with Inno Setup..."
    & $Iscc $Iss
    if ($LASTEXITCODE -ne 0) { throw "ISCC failed with exit code $LASTEXITCODE" }
    $setup = Get-ChildItem $InstallerDir -Filter "WcsCadSetup-*.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($setup) {
        Write-Host ""
        Write-Host "Installer ready:"
        Write-Host "  $($setup.FullName)"
        exit 0
    }
    Write-Warning "ISCC ran but no WcsCadSetup-*.exe found in $InstallerDir"
}

# Fallback: ZIP + admin install script (no Inno Setup required)
$ZipName = "WcsCad-2.00-win-x64.zip"
$ZipPath = Join-Path $InstallerDir $ZipName
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
Compress-Archive -Path (Join-Path $PublishDir "*") -DestinationPath $ZipPath -Force

$Readme = @"
WCS CAD — install folder (do NOT use publish\win-x64-single; that build is obsolete).

Run the app now (portable):
  $PublishDir\WinCadSolution.exe

Prerequisites on the PC:
  - .NET 8 Desktop Runtime is bundled (no separate .NET download needed)
  - Microsoft Edge WebView2 Runtime (usually preinstalled on Windows 11)

Installer options:
  1) Install Inno Setup 6, then run:  scripts\build-installer.ps1
     winget install JRSoftware.InnoSetup
  2) Or run as Administrator:  publish\installer\Install-WcsCad.ps1
"@
$Readme | Set-Content -Path (Join-Path $InstallerDir "README-INSTALL.txt") -Encoding UTF8

Write-Host ""
Write-Host "Inno Setup not found. Created:"
Write-Host "  $ZipPath"
Write-Host "  $InstallerDir\Install-WcsCad.ps1"
Write-Host ""
Write-Host "Install Inno Setup for a single Setup.exe:"
Write-Host "  winget install JRSoftware.InnoSetup"
Write-Host "  Then re-run: .\scripts\build-installer.ps1"