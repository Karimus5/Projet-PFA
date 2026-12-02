# Recrée À ZÉRO la plateforme de DÉMONSTRATION (étape 10). Opération DESTRUCTRICE, limitée à :
#   - les bases auth_db_demo, claim_db_demo, notification_db_demo, stats_db_demo (liste fixe,
#     contrôle du suffixe _demo : auth_db, claim_db, notification_db, stats_db ne sont JAMAIS visées) ;
#   - l'hôte virtuel RabbitMQ « demo » (files de démonstration) ;
#   - le dossier des pièces jointes de démonstration (%USERPROFILE%\reclamations-data\attachments-demo,
#     ou CLAIMS_DEMO_STORAGE_DIR) ; jamais celui de travail.
#
#   powershell -ExecutionPolicy Bypass -File scripts\reset-demo.ps1
#
# Confirmation : taper DEMO (aucune option pour la sauter). Les services doivent être ARRÊTÉS
# (scripts\stop-all.ps1) : une base utilisée ne peut pas être supprimée. Les schémas sont recréés par
# Flyway au prochain « start-all.ps1 -Demo », l'admin par AdminAccountInitializer (.env).

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\Common.ps1')

$state = Read-PlatformState
if ($state -and @($state.services | Where-Object { Get-Process -Id $_.pid -ErrorAction SilentlyContinue }).Count) {
  Write-Host "Des services lancés par start-all tournent encore : scripts\stop-all.ps1 d'abord." -ForegroundColor Red
  exit 1
}
if (-not (Test-DockerReady)) { Write-Host "Docker ne répond pas : démarrer Docker Desktop." -ForegroundColor Red; exit 1 }
Push-Location $script:RepoRoot
try { cmd /c "docker compose up -d postgres rabbitmq 2>&1" | Out-Null } finally { Pop-Location }

$storage = if ($env:CLAIMS_DEMO_STORAGE_DIR) { $env:CLAIMS_DEMO_STORAGE_DIR } else { Join-Path $env:USERPROFILE 'reclamations-data\attachments-demo' }
if (-not $storage.TrimEnd('\').EndsWith('-demo')) { Write-Host "Refusé : le dossier de pièces jointes de démo doit finir par « -demo » ($storage)." -ForegroundColor Red; exit 1 }

Write-Host ""
Write-Host "ATTENTION : suppression DÉFINITIVE des données de DÉMONSTRATION :" -ForegroundColor Yellow
foreach ($db in $script:DemoDatabases) { Write-Host "  - base $db" -ForegroundColor Yellow }
Write-Host "  - hôte virtuel RabbitMQ « demo »" -ForegroundColor Yellow
Write-Host "  - dossier $storage" -ForegroundColor Yellow
Write-Host "Les bases de travail (auth_db, claim_db, notification_db, stats_db) ne sont PAS touchées."
$answer = Read-Host "Tapez DEMO pour confirmer"
if ($answer -cne 'DEMO') { Write-Host "Annulé : rien n'a été modifié."; exit 1 }

# Attente de PostgreSQL (conteneur peut-être tout juste démarré).
$deadline = (Get-Date).AddSeconds(60)
do { $r = Invoke-Psql 'postgres' 'SELECT 1;'; if ($r.ExitCode -ne 0) { Start-Sleep 2 } } while ($r.ExitCode -ne 0 -and (Get-Date) -lt $deadline)

foreach ($db in $script:DemoDatabases) {
  Assert-DemoDatabase $db   # double contrôle : nom de la liste fixe ET suffixe _demo
  $r = Invoke-Psql 'postgres' "DROP DATABASE IF EXISTS $db WITH (FORCE);`nCREATE DATABASE $db;"
  Write-Check "Base $db recréée vide" ($r.ExitCode -eq 0) $r.Error
}

$r = Invoke-ContainerShell 'reclamations-rabbitmq' @'
rabbitmqctl -q list_vhosts | grep -qx demo && rabbitmqctl -q delete_vhost demo
exit 0
'@
$ok = ($r.ExitCode -eq 0) -and (Initialize-DemoVhost)
Write-Check "Hôte virtuel RabbitMQ « demo » recréé vide" $ok $r.Error

if (Test-Path $storage) { Remove-Item -LiteralPath $storage -Recurse -Force }
Write-Check "Pièces jointes de démonstration supprimées ($storage)" (-not (Test-Path $storage))

Write-Host ""
Write-Host "Suite : scripts\start-all.ps1 -Demo, puis scripts\seed-demo.ps1 (et scripts\shift-demo-dates.ps1)." -ForegroundColor Green
if ($script:CheckKo) { exit 1 }
