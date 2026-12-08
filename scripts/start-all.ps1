# Démarre toute la plateforme dans l'ordre, une fenêtre PowerShell par service, en attendant que
# chaque service soit en bonne santé avant de lancer le suivant (étape 10).
#
#   powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1 -Demo     # base de DÉMONSTRATION
#   powershell -ExecutionPolicy Bypass -File scripts\start-all.ps1           # base de TRAVAIL
#
# Options : -Demo (profil Spring « demo » : bases *_db_demo, vhost RabbitMQ « demo », pièces jointes
# à part), -NoFrontend, -NoAi, -TimeoutSec (attente maximale par service, défaut 240).
#
# Vérifications préalables (rien n'est tué ni supprimé) : Docker, fichier .env (noms des variables
# seulement, aucune valeur affichée), JAVA_HOME (défaut %USERPROFILE%\.jdks\openjdk-25 si absent ou
# invalide), venv du service IA, Node/npm, ports libres (sinon liste des processus qui les occupent).
#
# Les PID des fenêtres lancées sont enregistrés dans .run/platform.json (ignoré par Git) :
# scripts\stop-all.ps1 n'arrête QUE ces processus.

param(
  [switch]$Demo,
  [switch]$NoFrontend,
  [switch]$NoAi,
  [int]$TimeoutSec = 240
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\Common.ps1')
$root = $script:RepoRoot
$mode = if ($Demo) { 'demo' } else { 'travail' }

Write-Host "Plateforme de réclamations : démarrage en mode $($mode.ToUpper())" -ForegroundColor Cyan
$problems = @()

# --- 1. Vérifications ------------------------------------------------------------------------------
Write-Step '1. Vérifications'

$existing = Read-PlatformState
if ($existing) {
  $alive = @($existing.services | Where-Object { Get-Process -Id $_.pid -ErrorAction SilentlyContinue })
  if ($alive.Count -gt 0) {
    Write-Host "Une plateforme lancée par ce script tourne encore ($($alive.Count) fenêtre(s), mode $($existing.mode))." -ForegroundColor Yellow
    Write-Host "Arrêtez-la d'abord : powershell -ExecutionPolicy Bypass -File scripts\stop-all.ps1"
    exit 1
  }
}

$cfg = Read-DotEnv
if (-not $cfg) { $problems += "Fichier .env absent à la racine : copier .env.example en .env et le remplir." }
else {
  $required = 'POSTGRES_USER', 'POSTGRES_PASSWORD', 'JWT_SECRET', 'ADMIN_EMAIL', 'ADMIN_PASSWORD', 'RABBITMQ_USER', 'RABBITMQ_PASSWORD'
  if (-not $NoAi) { $required += 'AI_SERVICE_API_KEY' }
  $missing = @($required | Where-Object { -not $cfg[$_] })
  if ($missing.Count) { $problems += ".env : variable(s) vide(s) ou absente(s) : $($missing -join ', ')" }
  else { Write-Check ".env présent, variables requises renseignées (valeurs non affichées)" $true }
}

# JAVA_HOME : celui de l'utilisateur s'il est valide, sinon le JDK 25 par défaut.
$javaHome = $env:JAVA_HOME
if (-not $javaHome -or -not (Test-Path (Join-Path $javaHome 'bin\java.exe'))) {
  if ($javaHome) { Write-Info "JAVA_HOME invalide ($javaHome) : valeur par défaut utilisée." }
  $javaHome = $script:DefaultJavaHome
}
$javaExe = Join-Path $javaHome 'bin\java.exe'
if (-not (Test-Path $javaExe)) { $problems += "JDK introuvable : $javaHome (installer un JDK 17+ ou définir JAVA_HOME)." }
else {
  $verLine = (cmd /c "`"$javaExe`" -version 2>&1" | Select-Object -First 1)
  $major = if ($verLine -match '"(\d+)') { [int]$Matches[1] } else { 0 }
  if ($major -lt 17) { $problems += "Java 17 ou plus requis ($verLine)." }
  else { Write-Check "JAVA_HOME = $javaHome ($verLine)" $true }
}

$venvPython = Join-Path $root 'services\ai-classifier-service\venv\Scripts\python.exe'
if (-not $NoAi) {
  if (-not (Test-Path $venvPython)) { $problems += "venv du service IA absent : voir README « Module IA », Installation (ou -NoAi)." }
  else { Write-Check "venv du service IA présent" $true }
}
if (-not $NoFrontend) {
  if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { $problems += "npm introuvable dans le PATH (installer Node.js 22)." }
  elseif (-not (Test-Path (Join-Path $root 'frontend\node_modules'))) { $problems += "frontend\node_modules absent : lancer « cd frontend; npm install »." }
  else { Write-Check "Node/npm et frontend\node_modules présents" $true }
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { $problems += "Docker introuvable dans le PATH (installer Docker Desktop)." }
elseif (-not (Test-DockerReady)) {
  $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
  if (Test-Path $desktop) {
    Write-Info "Docker ne répond pas : lancement de Docker Desktop (jusqu'à 3 min)..."
    Start-Process $desktop | Out-Null
    $deadline = (Get-Date).AddMinutes(3)
    while (-not (Test-DockerReady) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 3 }
  }
  if (Test-DockerReady) { Write-Check "Docker prêt" $true } else { $problems += "Docker ne répond pas : démarrer Docker Desktop puis relancer." }
} else { Write-Check "Docker prêt" $true }

# Ports : on LISTE les occupants, on ne tue rien.
$services = @(Get-PlatformServices | Where-Object {
  -not ($NoAi -and $_.Kind -eq 'python') -and -not ($NoFrontend -and $_.Kind -eq 'node')
})
$busy = @()
foreach ($s in $services) { $busy += @(Get-PortOwner $s.Port) }
if ($busy.Count) {
  foreach ($b in $busy) { Write-Host "       port $($b.Port) occupé par $($b.Name) (PID $($b.Pid))" -ForegroundColor Yellow }
  $problems += "Ports occupés (rien n'a été arrêté) : fermez ces processus vous-même, ou scripts\stop-all.ps1 s'ils viennent d'un start-all précédent."
} else { Write-Check "Ports $(($services | ForEach-Object { $_.Port }) -join ', ') libres" $true }

if ($problems.Count) {
  Write-Host ""
  foreach ($p in $problems) { Write-Host "PROBLÈME  $p" -ForegroundColor Red }
  exit 1
}

# --- 2. Infrastructure (PostgreSQL, RabbitMQ) -------------------------------------------------------
Write-Step '2. PostgreSQL et RabbitMQ (Docker Compose)'
Push-Location $root
# Par cmd : docker compose écrit sa progression sur stderr (erreur pour PowerShell 5.1 si redirigé).
try { cmd /c "docker compose up -d postgres rabbitmq 2>&1" | Out-Host } finally { Pop-Location }
foreach ($c in 'reclamations-postgres', 'reclamations-rabbitmq') {
  $deadline = (Get-Date).AddSeconds(120)
  do {
    $health = (& docker inspect --format '{{.State.Health.Status}}' $c 2>$null)
    if ($health -ne 'healthy') { Start-Sleep -Seconds 2 }
  } while ($health -ne 'healthy' -and (Get-Date) -lt $deadline)
  Write-Check "$c : $health" ($health -eq 'healthy')
  if ($health -ne 'healthy') { exit 1 }
}

# Bases de travail (création idempotente, comme docker/postgres/init) ; en mode démo, bases _demo et
# vhost « demo » (création seulement, jamais de suppression ici).
$dbs = if ($Demo) { $script:DemoDatabases } else { @('auth_db', 'claim_db', 'notification_db', 'stats_db') }
$sql = ($dbs | ForEach-Object { "SELECT 'CREATE DATABASE $_' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '$_')\gexec" }) -join "`n"
$r = Invoke-Psql 'postgres' $sql
Write-Check "Bases présentes : $($dbs -join ', ')" ($r.ExitCode -eq 0) $r.Error
if ($Demo) {
  $ok = Initialize-DemoVhost
  Write-Check "RabbitMQ : hôte virtuel « demo » présent, droits de l'utilisateur du .env" $ok
  if (-not $ok) { exit 1 }
}

# --- 3. Services ----------------------------------------------------------------------------------
Write-Step "3. Services (une fenêtre chacun, attente de santé, $TimeoutSec s max)"
$logDir = Join-Path $script:RunDir 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$state = [ordered]@{ mode = $mode; startedAt = (Get-Date).ToString('o'); javaHome = $javaHome; services = @() }
Write-PlatformState $state

foreach ($s in $services) {
  $title = "$($s.Name) ($mode)"
  # Profil « demo » SEULEMENT pour les services qui ont une base : config-server a son propre profil
  # (native), qu'une variable SPRING_PROFILES_ACTIVE remplacerait (il ne démarrerait plus).
  $withDb = $s.Name -in 'auth-service', 'claim-service', 'notification-service', 'stats-service'
  $profileLine = if ($Demo -and $withDb) { "`$env:SPRING_PROFILES_ACTIVE = 'demo'" } else { "Remove-Item Env:SPRING_PROFILES_ACTIVE -ErrorAction SilentlyContinue" }
  # Sortie affichée dans la fenêtre ET copiée dans .run\logs\<service>.log (diagnostic).
  $log = Join-Path $logDir "$($s.Name).log"
  switch ($s.Kind) {
    'maven'  { $run = "Set-Location '$root'; cmd /c '.\mvnw.cmd -B -pl services/$($s.Name) spring-boot:run 2>&1' | Tee-Object -FilePath '$log'" }
    'python' { $run = "Set-Location '$root\services\ai-classifier-service'; cmd /c '.\venv\Scripts\python.exe -m api 2>&1' | Tee-Object -FilePath '$log'" }
    'node'   { $run = "Set-Location '$root\frontend'; cmd /c 'npm.cmd run dev -- --port 5173 --strictPort 2>&1' | Tee-Object -FilePath '$log'" }
  }
  $cmd = "`$Host.UI.RawUI.WindowTitle = '$title'; `$env:JAVA_HOME = '$javaHome'; `$env:Path = '$javaHome\bin;' + `$env:Path; $profileLine; $run"
  # -EncodedCommand (UTF-16 en base 64) : aucun problème de guillemets ni d'espaces (Start-Process
  # de PowerShell 5.1 ne protège pas les arguments qui contiennent des espaces).
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($cmd))
  $proc = Start-Process powershell.exe -ArgumentList "-NoExit -NoProfile -ExecutionPolicy Bypass -EncodedCommand $encoded" -PassThru
  $state.services += [ordered]@{ name = $s.Name; port = $s.Port; pid = $proc.Id; processStart = $proc.StartTime.ToString('o') }
  Write-PlatformState $state

  $started = Get-Date
  $deadline = $started.AddSeconds($TimeoutSec)
  $healthy = $false
  while ((Get-Date) -lt $deadline) {
    if (Test-HttpOk $s.Health) { $healthy = $true; break }
    if ($proc.HasExited) { break }
    Start-Sleep -Seconds 2
  }
  $secs = [int]((Get-Date) - $started).TotalSeconds
  Write-Check "$($s.Name) prêt sur le port $($s.Port) ($secs s, fenêtre PID $($proc.Id))" $healthy "(voir la fenêtre « $title » ou .run\logs\$($s.Name).log)"
  if (-not $healthy) {
    Write-Host "Démarrage interrompu. Les fenêtres déjà ouvertes restent ; arrêt : scripts\stop-all.ps1" -ForegroundColor Red
    exit 1
  }
}

# --- 4. Routage par la gateway (Eureka) -----------------------------------------------------------
Write-Step '4. Routage par la gateway'
# La gateway relit le registre Eureka toutes les 30 s : un service tout juste démarré répond 503.
$token = Get-ApiToken $cfg.ADMIN_EMAIL $cfg.ADMIN_PASSWORD
Write-Check "Connexion de l'admin du .env par la gateway" ([bool]$token)
if ($token) {
  $probes = [ordered]@{ 'claim-service' = '/api/claims/services'; 'notification-service' = '/api/notifications/unread-count'; 'stats-service' = '/api/stats/overview' }
  foreach ($name in $probes.Keys) {
    $deadline = (Get-Date).AddSeconds(90)
    do {
      $r = Invoke-Api GET $probes[$name] $token
      if ($r.Status -ne 200) { Start-Sleep -Seconds 3 }
    } while ($r.Status -ne 200 -and (Get-Date) -lt $deadline)
    Write-Check "$name joignable par la gateway" ($r.Status -eq 200) "(HTTP $($r.Status))"
  }
}
$token = $null

Write-Host ""
if ($script:CheckKo -eq 0) {
  Write-Host "Plateforme prête (mode $mode) : http://localhost:5173" -ForegroundColor Green
  if ($Demo) { Write-Host "Données de démonstration : powershell -ExecutionPolicy Bypass -File scripts\seed-demo.ps1" }
  Write-Host "Arrêt : powershell -ExecutionPolicy Bypass -File scripts\stop-all.ps1"
  exit 0
}
Write-Host "$($script:CheckKo) vérification(s) en échec." -ForegroundColor Red
exit 1
