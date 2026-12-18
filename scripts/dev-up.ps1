<#
.SYNOPSIS
Starts all 4 local MitraLoan services (Hardhat :8545, ML :8001, API :4000, Web :5173) with health checks.
#>
$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$LogDir = Join-Path $RepoRoot "data\logs"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$EmptyStdin = Join-Path $LogDir "empty.stdin"
Set-Content -Path $EmptyStdin -Value "" -NoNewline

function Wait-HttpHealth {
    param(
        [string]$Name,
        [string]$Url,
        [int]$TimeoutSeconds = 45
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        try {
            $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
            if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400) {
                Write-Host "[OK] $Name is healthy at $Url" -ForegroundColor Green
                return
            }
        } catch {
            Start-Sleep -Milliseconds 750
        }
    }
    throw "[FAIL] Timed out waiting for $Name at $Url"
}

function Wait-TcpPort {
    param(
        [string]$Name,
        [string]$HostName = "127.0.0.1",
        [int]$Port,
        [int]$TimeoutSeconds = 45
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $client = New-Object System.Net.Sockets.TcpClient
        try {
            $iar = $client.BeginConnect($HostName, $Port, $null, $null)
            if ($iar.AsyncWaitHandle.WaitOne(500, $false) -and $client.Connected) {
                $client.Close()
                Write-Host "[OK] $Name listening on ${HostName}:${Port}" -ForegroundColor Green
                return
            }
        } catch {
        } finally {
            $client.Dispose()
        }
        Start-Sleep -Milliseconds 500
    }
    throw "[FAIL] Timed out waiting for $Name on ${HostName}:${Port}"
}

Write-Host "Starting MitraLoan local stack from $RepoRoot ..." -ForegroundColor Cyan

# 0. Build @mitraloan/shared so API & seed resolve dist/index.js cleanly
Write-Host "Building @mitraloan/shared..." -ForegroundColor Yellow
Push-Location $RepoRoot
try {
    pnpm.cmd --filter @mitraloan/shared build
    if ($LASTEXITCODE -ne 0) { throw "Shared package build failed" }
} finally {
    Pop-Location
}

# 1. Start Hardhat local EVM (:8545)
$chainProc = Start-Process -FilePath "pnpm.cmd" -ArgumentList "--filter", "@mitraloan/contracts", "node" `
    -WorkingDirectory $RepoRoot `
    -WindowStyle Hidden `
    -RedirectStandardInput $EmptyStdin `
    -RedirectStandardOutput (Join-Path $LogDir "hardhat.out.log") `
    -RedirectStandardError (Join-Path $LogDir "hardhat.err.log") `
    -PassThru
Wait-TcpPort -Name "Hardhat EVM" -Port 8545

# Deploy MitraLoanRegistry to localhost
Write-Host "Deploying MitraLoanRegistry.sol to localhost..." -ForegroundColor Yellow
Push-Location $RepoRoot
try {
    pnpm.cmd --filter @mitraloan/contracts deploy:local
    if ($LASTEXITCODE -ne 0) { throw "Contract deployment failed" }
} finally {
    Pop-Location
}

# 2. Start Python ML Service (:8001)
$mlDir = Join-Path $RepoRoot "apps\ml"
$venvPython = Join-Path $mlDir ".venv\Scripts\python.exe"
$pythonExe = if (Test-Path $venvPython) { $venvPython } else { "python" }
$mlProc = Start-Process -FilePath $pythonExe `
    -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8001" `
    -WorkingDirectory $mlDir `
    -WindowStyle Hidden `
    -RedirectStandardInput $EmptyStdin `
    -RedirectStandardOutput (Join-Path $LogDir "ml.out.log") `
    -RedirectStandardError (Join-Path $LogDir "ml.err.log") `
    -PassThru
Wait-HttpHealth -Name "ML Risk Service" -Url "http://127.0.0.1:8001/health"

# 3. Start Express API Gateway (:4000)
$apiProc = Start-Process -FilePath "pnpm.cmd" -ArgumentList "--filter", "@mitraloan/api", "dev" `
    -WorkingDirectory $RepoRoot `
    -WindowStyle Hidden `
    -RedirectStandardInput $EmptyStdin `
    -RedirectStandardOutput (Join-Path $LogDir "api.out.log") `
    -RedirectStandardError (Join-Path $LogDir "api.err.log") `
    -PassThru
Wait-HttpHealth -Name "MitraLoan API" -Url "http://127.0.0.1:4000/api/health"

# 4. Start Vite React Web UI (:5173)
$webDir = Join-Path $RepoRoot "apps\web"
$viteBin = Join-Path $webDir "node_modules\vite\bin\vite.js"
if (Test-Path $viteBin) {
    $webProc = Start-Process -FilePath "node" -ArgumentList $viteBin, "--host", "127.0.0.1", "--port", "5173" `
        -WorkingDirectory $webDir `
        -WindowStyle Hidden `
        -RedirectStandardInput $EmptyStdin `
        -RedirectStandardOutput (Join-Path $LogDir "web.out.log") `
        -RedirectStandardError (Join-Path $LogDir "web.err.log") `
        -PassThru
} else {
    $webProc = Start-Process -FilePath "pnpm.cmd" -ArgumentList "--filter", "@mitraloan/web", "dev" `
        -WorkingDirectory $RepoRoot `
        -WindowStyle Hidden `
        -RedirectStandardInput $EmptyStdin `
        -RedirectStandardOutput (Join-Path $LogDir "web.out.log") `
        -RedirectStandardError (Join-Path $LogDir "web.err.log") `
        -PassThru
}
Wait-TcpPort -Name "MitraLoan Web UI" -Port 5173
Wait-HttpHealth -Name "MitraLoan Web UI" -Url "http://127.0.0.1:5173"

Write-Host ""
Write-Host "All MitraLoan services are UP:" -ForegroundColor Green
Write-Host "  Hardhat EVM : http://127.0.0.1:8545 (PID $($chainProc.Id))"
Write-Host "  ML Service  : http://127.0.0.1:8001 (PID $($mlProc.Id))"
Write-Host "  API Server  : http://127.0.0.1:4000 (PID $($apiProc.Id))"
Write-Host "  Web UI      : http://127.0.0.1:5173 (PID $($webProc.Id))"
Write-Host "Run 'pnpm seed' in another terminal to populate demo users, products, and sample loans."

