# 小浣熊多账号本地一键签到
# 用法: powershell -NoProfile -ExecutionPolicy Bypass -File run-checkin.ps1
# 可选参数: -Status (只读巡检，不领取)
param([switch]$Status)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

if (-not (Test-Path (Join-Path $root "node_modules"))) {
    Write-Host "[setup] npm install ..."
    npm install | Out-Host
}

$tokensPath = Join-Path $root "tokens.json"
if (-not (Test-Path $tokensPath)) {
    Write-Host "缺少 $tokensPath。请先运行: node scripts/login-multi.mjs --count 6"
    exit 1
}

$raw = Get-Content $tokensPath -Raw -Encoding UTF8 | ConvertFrom-Json
$accounts = $raw.accounts
if (-not $accounts -or $accounts.Count -eq 0) {
    Write-Host "tokens.json 里没有账号。请先运行: node scripts/login-multi.mjs --count 6"
    exit 1
}

$list = @()
$i = 0
foreach ($a in $accounts) {
    $i++
    $name = if ($a.name) { $a.name } else { "账号$i" }
    $list += [pscustomobject]@{ name = $name; token = $a.token }
}

$env:XHX_ACCOUNTS = ($list | ConvertTo-Json -Compress -Depth 5)
$argsList = @("multi-checkin.mjs")
if ($Status) { $argsList += "--status" }

Write-Host "[run] $($list.Count) 个账号: $(($list | ForEach-Object { $_.name }) -join ', ')"
& node @argsList
exit $LASTEXITCODE
