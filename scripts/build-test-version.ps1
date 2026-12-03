# Build the Depot Desk test build (Windows).
#
#   powershell -ExecutionPolicy Bypass -File scripts\build-test-version.ps1
#
# Output: dist\DepotDesk\DepotDesk.exe (self-contained win-x64 single file)
# Options: -SkipTests, -Output <dir>, -FrameworkDependent
#
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI.

param(
    [string]$Output = "dist\DepotDesk",
    [switch]$SkipTests,
    [switch]$FrameworkDependent
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
    if (-not $SkipTests) {
        Write-Host "==> xUnit tests" -ForegroundColor Cyan
        dotnet test tests\DepotDesk.Tests -c Release
        if ($LASTEXITCODE -ne 0) { throw "xUnit tests failed" }

        $node = Get-Command node -ErrorAction SilentlyContinue
        if ($node) {
            Write-Host "==> static checks (node --test)" -ForegroundColor Cyan
            & $node.Source --test tests\check.mjs
            if ($LASTEXITCODE -ne 0) { throw "static checks failed" }
        }
        else {
            Write-Warning "node not found; skipping tests/check.mjs"
        }
    }

    Write-Host "==> publish to $Output" -ForegroundColor Cyan
    $running = Get-Process DepotDesk -ErrorAction SilentlyContinue
    if ($running) {
        Write-Warning "Stopping running Depot Desk so the output exe can be replaced"
        $running | Stop-Process -Force
        Start-Sleep -Milliseconds 500
    }

    $dotnetArgs = @(
        "publish", "src\DepotDesk.Desktop\DepotDesk.Desktop.csproj",
        "-c", "Release", "-r", "win-x64", "-o", $Output
    )
    if ($FrameworkDependent) {
        $dotnetArgs += @("--self-contained", "false")
    }
    else {
        $dotnetArgs += @(
            "--self-contained", "true",
            "-p:PublishSingleFile=true",
            "-p:IncludeNativeLibrariesForSelfExtract=true"
        )
    }
    dotnet @dotnetArgs
    if ($LASTEXITCODE -ne 0) { throw "publish failed" }

    $exe = Join-Path $root (Join-Path $Output "DepotDesk.exe")
    $size = [math]::Round((Get-Item $exe).Length / 1MB, 1)
    Write-Host "==> done: $exe ($size MB)" -ForegroundColor Green
}
finally {
    Pop-Location
}
