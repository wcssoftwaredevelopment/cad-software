# WCS CAD — full production publish (frontend protection + .NET Release + cleanup)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Proj = Join-Path $Root "src\WinCadSolution.App\WinCadSolution.App.csproj"
$PublishOut = Join-Path $Root "publish\win-x64-release"
$InstallerOut = Join-Path $Root "publish\installer"

Push-Location $Root
try {
  if (-not (Test-Path "node_modules\terser")) {
    npm install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm install failed with exit code $LASTEXITCODE" }
  }

  dotnet publish $Proj -c Release -p:PublishProfile=win-x64-release
  if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed with exit code $LASTEXITCODE" }

  if (Test-Path $PublishOut) {
    Get-ChildItem -Path $PublishOut -Recurse -Include *.pdb, *.xml -ErrorAction SilentlyContinue | Remove-Item -Force
    $looseWww = Join-Path $PublishOut "wwwroot"
    if (Test-Path $looseWww) {
      Write-Warning "Removing loose wwwroot from publish output (UI is embedded in Release)."
      Remove-Item -Recurse -Force $looseWww
    }
  }

  Write-Host ""
  Write-Host "Published to: $PublishOut"
  Write-Host "Optional: build installer with Inno Setup (installer\WcsCadSetup.iss) after setting MyAppVersion."
  Write-Host "Optional: run obfuscator on WinCadSolution.dll (see docs\RELEASE_SECURITY.md)."
}
finally {
  Pop-Location
}