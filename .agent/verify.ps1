<#
.SYNOPSIS
MitraLoan monorepo verification script (guardrails, types, tests, builds, git branches).
#>
$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$failures = @()

function Check-File {
    param([string]$RelPath)
    $full = Join-Path $RepoRoot $RelPath
    if (-not (Test-Path $full)) {
        $script:failures += "Missing required file: $RelPath"
    } else {
        Write-Host "[OK] $RelPath" -ForegroundColor Green
    }
}

Write-Host "=== 1. Required Frozen Files ===" -ForegroundColor Cyan
@(
    "packages\shared\src\types.ts",
    "packages\shared\src\canonical.ts",
    "docs\API_CONTRACT.md",
    "docs\architecture.md",
    "docs\EVIDENCE.md",
    "README.md",
    "packages\contracts\contracts\MitraLoanRegistry.sol",
    "apps\ml\app\main.py",
    "apps\api\src\index.ts",
    "apps\web\vite.config.ts",
    "scripts\dev-up.ps1",
    "scripts\seed-demo.ts"
) | ForEach-Object { Check-File $_ }

Write-Host "=== 2. Engineering Guardrail Checks ===" -ForegroundColor Cyan
$pkgFiles = Get-ChildItem -Path $RepoRoot -Recurse -Filter "package.json" | Where-Object { $_.FullName -notmatch "node_modules" }
foreach ($pf in $pkgFiles) {
    $raw = Get-Content $pf.FullName -Raw
    if ($raw -match '"better-sqlite3"') {
        $failures += "Forbidden dependency 'better-sqlite3' found in $($pf.FullName)"
    }
    if ($raw -match '"next"') {
        $failures += "Forbidden framework 'next' found in $($pf.FullName)"
    }
}
Write-Host "[OK] Zero better-sqlite3 / Next.js violations" -ForegroundColor Green

Write-Host "=== 3. Toolchain & Test Checks ===" -ForegroundColor Cyan
Push-Location $RepoRoot
try {
    if (Get-Command pnpm -ErrorAction SilentlyContinue) {
        pnpm typecheck
        if ($LASTEXITCODE -ne 0) { $failures += "pnpm typecheck failed" }

        pnpm --filter @mitraloan/contracts test
        if ($LASTEXITCODE -ne 0) { $failures += "Hardhat contract tests failed" }

        pnpm --filter @mitraloan/api test
        if ($LASTEXITCODE -ne 0) { $failures += "API unit tests failed" }

        pnpm --filter @mitraloan/web build
        if ($LASTEXITCODE -ne 0) { $failures += "Web Vite build failed" }
    } else {
        $failures += "pnpm is not installed or not on PATH"
    }

    if (Get-Command pytest -ErrorAction SilentlyContinue) {
        Push-Location (Join-Path $RepoRoot "apps\ml")
        pytest
        if ($LASTEXITCODE -ne 0) { $failures += "ML pytest failed" }
        Pop-Location
    } else {
        $failures += "pytest is not installed or not on PATH"
    }

    if (Get-Command git -ErrorAction SilentlyContinue) {
        $branches = git branch --list
        foreach ($b in @("main", "dev", "feat/contracts-chain-vivek", "feat/ml-service-mohan", "feat/api-identity-ipfs-lukku", "feat/web-ui-harshitha")) {
            if (-not ($branches -match [regex]::Escape($b))) {
                $failures += "Missing git branch: $b"
            }
        }
    } else {
        $failures += "git is not installed or not on PATH"
    }
} finally {
    Pop-Location
}

if ($failures.Count -gt 0) {
    Write-Host ""
    Write-Host "VERIFICATION FAILED:" -ForegroundColor Red
    $failures | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
    exit 1
}

Write-Host ""
Write-Host "ALL MITRALOAN VERIFICATION CHECKS PASSED!" -ForegroundColor Green
