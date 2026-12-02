# Arrête UNIQUEMENT ce que scripts\start-all.ps1 a lancé (étape 10).
#
#   powershell -ExecutionPolicy Bypass -File scripts\stop-all.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\stop-all.ps1 -Infra   # + docker compose stop
#
# Sécurité : seuls les PID enregistrés dans .run/platform.json sont visés, et seulement si le
# processus a la MÊME date de démarrage qu'à l'enregistrement (sinon le PID a été réutilisé par un
# autre programme : on n'y touche pas). L'arbre de processus de chaque fenêtre (PowerShell → mvnw →
# Java) est d'abord fermé normalement (taskkill /T), puis forcé après 20 s s'il résiste.
# Un port encore occupé par un processus étranger est seulement SIGNALÉ.
# -Infra : arrête aussi les conteneurs PostgreSQL et RabbitMQ (docker compose stop ; données
# conservées, jamais « down -v »).

param([switch]$Infra)

$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'lib\Common.ps1')

$state = Read-PlatformState
if (-not $state) {
  Write-Host "Aucune plateforme enregistrée (.run/platform.json absent) : rien à arrêter."
} else {
  Write-Host "Arrêt de la plateforme (mode $($state.mode), lancée le $($state.startedAt))" -ForegroundColor Cyan
  $targets = @()
  foreach ($s in @($state.services)) {
    $p = Get-Process -Id $s.pid -ErrorAction SilentlyContinue
    if (-not $p) { Write-Info "$($s.name) : déjà arrêté"; continue }
    $sameProcess = $false
    try { $sameProcess = ([datetime]$s.processStart - $p.StartTime).Duration().TotalSeconds -lt 2 } catch { }
    if (-not $sameProcess) { Write-Host "       $($s.name) : PID $($s.pid) réutilisé par « $($p.ProcessName) », ignoré" -ForegroundColor Yellow; continue }
    $targets += $s
  }
  # Ordre inverse du démarrage (frontend d'abord, config-server en dernier).
  [array]::Reverse($targets)
  foreach ($s in $targets) {
    & taskkill.exe /PID $s.pid /T 2>&1 | Out-Null
  }
  $deadline = (Get-Date).AddSeconds(20)
  while ((Get-Date) -lt $deadline -and @($targets | Where-Object { Get-Process -Id $_.pid -ErrorAction SilentlyContinue }).Count) {
    Start-Sleep -Seconds 1
  }
  foreach ($s in $targets) {
    if (Get-Process -Id $s.pid -ErrorAction SilentlyContinue) {
      & taskkill.exe /PID $s.pid /T /F 2>&1 | Out-Null
      Write-Info "$($s.name) : arrêt forcé (fenêtre PID $($s.pid) et ses sous-processus)"
    } else {
      Write-Info "$($s.name) : arrêté"
    }
  }
  # Les processus Java lancés par Maven peuvent survivre à la fenêtre (parent disparu) : on les
  # retrouve par port, mais on n'arrête QUE ceux dont la ligne de commande désigne ce dépôt.
  Start-Sleep -Seconds 2
  $repo = $script:RepoRoot
  foreach ($s in @($state.services)) {
    foreach ($o in @(Get-PortOwner $s.port)) {
      $cim = Get-CimInstance Win32_Process -Filter "ProcessId = $($o.Pid)" -ErrorAction SilentlyContinue
      $line = if ($cim) { [string]$cim.CommandLine } else { '' }
      $ours = $line -and $line.IndexOf($repo, [StringComparison]::OrdinalIgnoreCase) -ge 0
      if ($ours -and $o.Name -in 'java', 'python', 'node') {
        & taskkill.exe /PID $o.Pid /T /F 2>&1 | Out-Null
        Write-Info "$($s.name) : processus $($o.Name) restant (PID $($o.Pid)) arrêté"
      } else {
        Write-Host "       port $($s.port) toujours occupé par $($o.Name) (PID $($o.Pid)) : non lancé par start-all, laissé tel quel" -ForegroundColor Yellow
      }
    }
  }
  Remove-Item $script:StateFile -ErrorAction SilentlyContinue
}

if ($Infra) {
  Push-Location $script:RepoRoot
  try { cmd /c "docker compose stop postgres rabbitmq 2>&1" | Out-Host } finally { Pop-Location }
}
Write-Host "Terminé." -ForegroundColor Green
