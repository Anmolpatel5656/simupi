$ErrorActionPreference = "Stop"
$root = "C:\Users\User\virtual upi"
$frontend = Join-Path $root "frontend"
$backup = "$env:USERPROFILE\Desktop\Virtual-UPI-final-checkpoint-20261229"

function Stop-Now($message) {
    Write-Host "`nSTOP: $message" -ForegroundColor Red
    exit 1
}

Set-Location $root
$env:Path = "C:\Program Files\nodejs;$env:Path"

Write-Host "[1/6] Backup" -ForegroundColor Cyan
if (!(Test-Path $backup)) {
    New-Item -ItemType Directory -Path $backup | Out-Null
    robocopy $root "$backup\project" /E /XD node_modules .next .git /R:2 /W:2 | Out-Null
    if ($LASTEXITCODE -ge 8) { Stop-Now "Backup failed" }
}
Write-Host "Backup verified."

Write-Host "[2/6] Required files and secrets" -ForegroundColor Cyan
$required = @(
 "supabase\migrations\20261229125000_public_demo_rate_limits.sql",
 "netlify.toml",
 "frontend\package.json",
 "frontend\src\lib\upi-server.ts"
)
foreach ($f in $required) {
    if (!(Test-Path (Join-Path $root $f))) { Stop-Now "Missing $f" }
}
$envFile = Join-Path $frontend ".env.local"
if (!(Test-Path $envFile)) { Stop-Now "Missing frontend .env.local" }
$envText = Get-Content $envFile -Raw
$keys = @("SUPABASE_URL","SUPABASE_SECRET_KEY","UPI_PIN_PEPPER","RATE_LIMIT_SECRET","NEXT_PUBLIC_SUPABASE_URL","NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")
foreach ($key in $keys) {
    if ($envText -notmatch "(?m)^\s*$([regex]::Escape($key))\s*=\s*.+") { Stop-Now "Missing local variable $key" }
}
Remove-Variable envText
Write-Host "Checks passed."

Write-Host "[3/6] Supabase migration preview" -ForegroundColor Cyan
& "$root\node_modules\.bin\supabase.cmd" db push --dry-run
if ($LASTEXITCODE -ne 0) { Stop-Now "Migration preview failed" }

Write-Host "[4/6] Applying Supabase migration" -ForegroundColor Cyan
& "$root\node_modules\.bin\supabase.cmd" db push
if ($LASTEXITCODE -ne 0) { Stop-Now "Migration failed" }

Write-Host "[5/6] Production build" -ForegroundColor Cyan
Set-Location $frontend
& "C:\Program Files\nodejs\node.exe" ".\node_modules\next\dist\bin\next" build
if ($LASTEXITCODE -ne 0) { Stop-Now "Build failed" }

Write-Host "[6/6] Netlify production deployment" -ForegroundColor Cyan
Set-Location $root
$netlify = Get-Command netlify -ErrorAction SilentlyContinue
if (!$netlify) { Stop-Now "Netlify CLI not found. Deployment not attempted." }
& netlify deploy --build --prod
if ($LASTEXITCODE -ne 0) { Stop-Now "Netlify deployment failed" }

Write-Host "PIPELINE COMPLETED" -ForegroundColor Green
