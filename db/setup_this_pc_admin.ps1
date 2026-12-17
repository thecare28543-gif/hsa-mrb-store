# HSA MRB Store · one-time setup on THIS PC (run as administrator: right-click → Run with PowerShell as admin)
# 1) creates the database "hsa_mrb_store" owned by the existing role rs_app (the same role Resonance Store uses)
#    by letting the local "postgres" user in without a password from THIS PC only for a few seconds, then puts pg_hba.conf back
# 2) writes server-config.json (port 8082) with the rs_app password copied from ..\RESONANCE_STORE_2027\server-config.json
# 3) installs auto-start (Task "HSA MRB Store Server") and opens the firewall for port 8082 (Domain, Private)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$app = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$pgdata = 'C:\Program Files\PostgreSQL\18\data'
$hba = Join-Path $pgdata 'pg_hba.conf'
$svc = 'postgresql-x64-18'
$psql = 'C:\Program Files\PostgreSQL\18\bin\psql.exe'
$log = Join-Path $app 'db\setup-result.txt'
$out = @()
function Wait-Pg { for ($i = 0; $i -lt 40; $i++) { & $psql -h localhost -p 5432 -U postgres -d postgres -w -c 'select 1' *> $null; if ($LASTEXITCODE -eq 0) { return } Start-Sleep -Milliseconds 500 } }
Write-Host ''
Write-Host '  HSA MRB Store · ตั้งค่าฐานข้อมูล (แอดมิน)' -ForegroundColor Green

# --- server-config.json (password never shown) ---
$cfgPath = Join-Path $app 'server-config.json'
if (-not (Test-Path $cfgPath)) {
  $src = Join-Path (Split-Path -Parent $app) 'RESONANCE_STORE_2027\server-config.json'
  if (-not (Test-Path $src)) { throw "ไม่พบ $src (ต้องใช้รหัส rs_app จากเว็บ Resonance)" }
  $rc = Get-Content $src -Raw -Encoding UTF8 | ConvertFrom-Json
  $cfg = [ordered]@{ port = 8082; dataDir = 'data'; backupDir = ''; keepDays = 30; sessionHours = 12; secureCookie = 'auto'; trustProxy = $true
    database = [ordered]@{ host = $rc.database.host; port = $rc.database.port; database = 'hsa_mrb_store'; user = $rc.database.user; password = $rc.database.password } }
  [IO.File]::WriteAllText($cfgPath, ($cfg | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding $false))
  $out += 'server-config.json written (port 8082, database hsa_mrb_store)'
} else { $out += 'server-config.json already exists · kept' }

# --- database ---
$backup = Join-Path $pgdata ("pg_hba.conf.before-hsamrb-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
Copy-Item $hba $backup
$original = [IO.File]::ReadAllText($hba)
try {
  $open = "# TEMPORARY (HSA MRB Store setup) - removed automatically`r`nhost all postgres 127.0.0.1/32 trust`r`nhost all postgres ::1/128 trust`r`n"
  [IO.File]::WriteAllText($hba, $open + $original, (New-Object Text.UTF8Encoding $false))
  Restart-Service $svc; Wait-Pg
  $env:PGCLIENTENCODING = 'UTF8'
  $exists = & $psql -h localhost -p 5432 -U postgres -d postgres -w -t -A -c "select count(*) from pg_database where datname='hsa_mrb_store'"
  if ("$exists".Trim() -eq '1') { $out += 'hsa_mrb_store already exists · skipped' }
  else {
    $out += & $psql -h localhost -p 5432 -U postgres -d postgres -w -v ON_ERROR_STOP=1 -c "CREATE DATABASE hsa_mrb_store OWNER rs_app ENCODING 'UTF8' TEMPLATE template0" 2>&1
    if ($LASTEXITCODE -ne 0) { throw 'สร้างฐานข้อมูลไม่สำเร็จ' }
  }
  $out += & $psql -h localhost -p 5432 -U postgres -d hsa_mrb_store -w -v ON_ERROR_STOP=1 -c "REVOKE ALL ON DATABASE hsa_mrb_store FROM PUBLIC; GRANT ALL ON SCHEMA public TO rs_app;" 2>&1
  $out += 'DATABASE: OK'
} catch {
  $out += "DATABASE: FAIL · $($_.Exception.Message)"
  Write-Host "  ✖ $($_.Exception.Message)" -ForegroundColor Red
} finally {
  [IO.File]::WriteAllText($hba, $original, (New-Object Text.UTF8Encoding $false))
  Restart-Service $svc
  $out += "pg_hba.conf restored: $([IO.File]::ReadAllText($hba) -eq $original) (backup $backup)"
}

# --- auto-start + firewall ---
try {
  & (Join-Path $app 'deploy\install-autostart.ps1')
  $out += 'AUTOSTART: OK'
} catch { $out += "AUTOSTART: FAIL · $($_.Exception.Message)"; Write-Host "  ✖ $($_.Exception.Message)" -ForegroundColor Red }
[IO.File]::WriteAllLines($log, [string[]]($out | ForEach-Object { "$_" }), (New-Object Text.UTF8Encoding $false))
Write-Host '  ✔ เสร็จแล้ว · เปิด http://localhost:8082 แล้วตั้งแอดมินคนแรกด้วยรหัสใน data\setup-token.txt' -ForegroundColor Green
Start-Sleep 5
